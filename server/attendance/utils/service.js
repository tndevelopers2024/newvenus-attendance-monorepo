// Clinic settings and live QR token helpers.
const crypto = require('crypto');
const { ClinicSettings, Device, KioskToken } = require('../models');
const { generateOpaqueToken, generatePairingCode } = require('./helpers');

async function generateUniquePairingCode() {
    for (let i = 0; i < 20; i++) {
        const candidate = generatePairingCode();
        if (!(await Device.exists({ pairingCode: candidate }))) return candidate;
    }
    return `NV-${generateOpaqueToken(4).toUpperCase().replace(/[^A-Z0-9]/g, 'X').slice(0, 4)}`;
}

async function getOrCreateClinicSettings(config) {
    let doc = await ClinicSettings.findOne({ key: 'default' });
    if (!doc) {
        try {
            doc = await ClinicSettings.create({ key: 'default', ...config.clinicDefaults });
        } catch (err) {
            if (err?.code === 11000) doc = await ClinicSettings.findOne({ key: 'default' });
            else throw err;
        }
    }
    return doc;
}

function computeQrWindow(config, nowMs = Date.now()) {
    const windowMs = config.qrRotateSeconds * 1000;
    const slot = Math.floor(nowMs / windowMs);
    const windowStart = new Date(slot * windowMs);
    const rotatesAt = new Date((slot + 1) * windowMs);
    const expiresAt = new Date(rotatesAt.getTime() + config.qrGraceSeconds * 1000);
    return { slot, windowStart, rotatesAt, expiresAt };
}

function signSlotToken(config, slot, nonce = '') {
    const digest = crypto
        .createHmac('sha256', config.qrSecret)
        .update(nonce ? `${slot}:${nonce}` : String(slot))
        .digest('base64url')
        .slice(0, 22);
    return `nv_${digest}`;
}

async function cleanupOldTokens() {
    // Keep a day of tokens for the audit trail, drop older ones.
    await KioskToken.deleteMany({ expiresAt: { $lt: new Date(Date.now() - 24 * 3600 * 1000) } });
}

async function rotateKioskToken(config, userId = null) {
    await KioskToken.updateMany({ active: true }, { $set: { active: false } });
    const w = computeQrWindow(config);
    return KioskToken.create({
        token: signSlotToken(config, w.slot, generateOpaqueToken(8)),
        ...w,
        createdBy: userId,
        active: true,
    });
}

async function getOrCreateActiveKioskToken(config, userId = null) {
    const w = computeQrWindow(config);
    const existing = await KioskToken.findOne({ slot: w.slot, active: true });
    if (existing && existing.rotatesAt.getTime() > Date.now()) return existing;

    // Older slots stay valid for the grace seconds (checked at scan time), so they are not retired here.
    if (Math.random() < 0.02) cleanupOldTokens().catch(() => {});

    try {
        return await KioskToken.findOneAndUpdate(
            { slot: w.slot, active: true },
            { $setOnInsert: { token: signSlotToken(config, w.slot), ...w, createdBy: userId, active: true } },
            { upsert: true, returnDocument: 'after' }
        );
    } catch (err) {
        if (err?.code === 11000) {
            const winner = await KioskToken.findOne({ slot: w.slot, active: true });
            if (winner) return winner;
        }
        throw err;
    }
}

module.exports = {
    generateUniquePairingCode,
    getOrCreateClinicSettings,
    rotateKioskToken,
    getOrCreateActiveKioskToken,
};
