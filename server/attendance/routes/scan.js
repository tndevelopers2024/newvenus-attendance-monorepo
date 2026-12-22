// Public staff routes used by the /scan page on staff phones. No CRM login here:
// each phone holds its own device token (kept in the phone's browser storage and sent in the body).
const express = require('express');
const { AttendanceLog, Device, KioskToken, Passkey, Staff } = require('../models');
const {
    cleanText,
    extractLiveQrToken,
    formatLocalDate,
    generateOpaqueToken,
    hashToken,
    normalizeIndianMobile,
} = require('../utils/helpers');
const { evaluatePresence, getClientIp, isIpAllowed } = require('../utils/presence');
const { generateUniquePairingCode, getOrCreateClinicSettings } = require('../utils/service');
const {
    passkeyState,
    saveChallenge,
    takeChallenge,
    buildRegistrationOptions,
    checkRegistration,
    buildAuthenticationOptions,
    checkAuthentication,
} = require('../utils/passkey');

const DOUBLE_SCAN_GUARD_MS = 2 * 60 * 1000;
const REGISTER_WINDOW_MS = 60 * 60 * 1000;
const REGISTER_MAX_PER_WINDOW = 10;
const STAFF_FIELDS = 'employeeCode fullName mobileNumber department roleTitle active';

// Small in-memory limit on new phone requests per IP, so the approvals list can't be flooded.
const registerHits = new Map();
function registerLimited(ip) {
    const now = Date.now();
    const entry = registerHits.get(ip);
    if (!entry || entry.resetAt <= now) {
        registerHits.set(ip, { count: 1, resetAt: now + REGISTER_WINDOW_MS });
        if (registerHits.size > 5000) {
            for (const [key, val] of registerHits) if (val.resetAt <= now) registerHits.delete(key);
        }
        return false;
    }
    entry.count += 1;
    return entry.count > REGISTER_MAX_PER_WINDOW;
}

function readDeviceToken(req) {
    const raw = req.body?.deviceToken;
    return typeof raw === 'string' && /^[A-Za-z0-9_-]{20,100}$/.test(raw) ? raw : null;
}

async function findDevice(req) {
    const rawToken = readDeviceToken(req);
    if (!rawToken) return null;
    return Device.findOne({ tokenHash: hashToken(rawToken) }).populate('staffId', STAFF_FIELDS);
}

async function getTodaySummary(staffId, config) {
    const today = formatLocalDate(new Date(), config.timeZone);
    const events = await AttendanceLog.find({ staffId, localDate: today }).sort({ recordedAt: 1 });
    const firstIn = events.find((e) => e.eventType === 'check_in') ?? null;
    const lastOut = [...events].reverse().find((e) => e.eventType === 'check_out') ?? null;
    const lastEvent = events.length > 0 ? events[events.length - 1] : null;
    return {
        date: today,
        lastEventType: lastEvent ? lastEvent.eventType : null,
        suggestedNext: lastEvent && lastEvent.eventType === 'check_in' ? 'check_out' : 'check_in',
        checkedInAt: firstIn ? firstIn.recordedAt : null,
        checkedOutAt: lastOut ? lastOut.recordedAt : null,
        events: events.map((e) => ({
            id: String(e._id),
            eventType: e.eventType,
            presenceMethod: e.presenceMethod,
            distanceMeters: e.distanceMeters ?? null,
            recordedAt: e.recordedAt,
        })),
    };
}

async function buildStatusPayload(req, device, config) {
    const settings = await getOrCreateClinicSettings(config);
    const presence = {
        clinicName: settings.clinicName,
        onClinicIp: isIpAllowed(getClientIp(req), settings.allowedIps, config.isProduction),
        radiusMeters: settings.radiusMeters,
    };

    if (!device) return { state: 'unregistered', presence };

    device.lastSeenAt = new Date();
    await device.save();

    const payload = {
        state: device.status,
        presence,
        device: {
            pairingCode: device.pairingCode,
            deviceLabel: device.deviceLabel,
            requestedCode: device.requestedCode,
            requestedName: device.requestedName,
            requestedMobile: device.requestedMobile || '',
            requestedDepartment: device.requestedDepartment,
            reviewNote: device.reviewNote ?? null,
            createdAt: device.createdAt,
            reviewedAt: device.reviewedAt ?? null,
        },
    };

    const staff = device.staffId && typeof device.staffId === 'object' ? device.staffId : null;
    if (device.status === 'approved' && staff && staff.active) {
        payload.staff = {
            employeeCode: staff.employeeCode,
            fullName: staff.fullName,
            department: staff.department,
            roleTitle: staff.roleTitle || '',
        };
        payload.today = await getTodaySummary(staff._id, config);
        const hasPasskey = Boolean(await Passkey.exists({ deviceId: device._id, staffId: staff._id }));
        payload.passkey = passkeyState(device, config, hasPasskey);
    } else if (device.status === 'approved') {
        payload.state = 'inactive';
    }
    return payload;
}

// Loads the phone and its staff profile; sends the right error and returns null if it can't check in.
async function approvedDeviceOrFail(req, res) {
    const device = await findDevice(req);
    if (!device) {
        res.status(403).json({ error: 'This phone is not registered yet. Request approval first.', code: 'NOT_REGISTERED' });
        return null;
    }
    if (device.status === 'pending') {
        res.status(403).json({ error: 'This phone is waiting for admin approval.', code: 'PENDING' });
        return null;
    }
    if (device.status !== 'approved') {
        res.status(403).json({ error: 'This phone has been revoked. Contact the admin.', code: 'REVOKED' });
        return null;
    }
    const staff = device.staffId && typeof device.staffId === 'object' ? device.staffId : null;
    if (!staff || !staff.active) {
        res.status(403).json({ error: 'This staff profile is inactive. Contact the admin.', code: 'INACTIVE' });
        return null;
    }
    return { device, staff };
}

// The live QR must be the one on the kiosk now (rotation window + grace).
async function findLiveKioskToken(rawQr, config) {
    const liveToken = extractLiveQrToken(rawQr);
    if (!liveToken) return { error: { status: 400, error: 'Scan the live QR at the reception desk.', code: 'LIVE_QR_REQUIRED' } };
    const kioskDoc = await KioskToken.findOne({ token: liveToken, active: true });
    const maxAllowedMs = kioskDoc
        ? Math.min(
            kioskDoc.expiresAt.getTime(),
            kioskDoc.windowStart.getTime() + (config.qrRotateSeconds + config.qrGraceSeconds) * 1000
        )
        : 0;
    if (!kioskDoc || Date.now() >= maxAllowedMs) {
        return { error: { status: 400, error: 'This QR has expired. Scan the live QR shown now.', code: 'QR_INVALID_OR_EXPIRED' } };
    }
    return { kioskDoc };
}

const PASSKEY_SETUP_ERROR = {
    error: 'Set up fingerprint / face lock on this phone before checking in.',
    code: 'PASSKEY_SETUP_REQUIRED',
};

function createScanRouter(config) {
    const router = express.Router();

    router.post('/status', async (req, res) => {
        const device = await findDevice(req);
        res.set('Cache-Control', 'no-store');
        return res.json(await buildStatusPayload(req, device, config));
    });

    router.post('/register', async (req, res) => {
        const existing = await findDevice(req);
        if (existing && (existing.status === 'pending' || existing.status === 'approved')) {
            return res.json(await buildStatusPayload(req, existing, config));
        }

        const employeeCode = cleanText(req.body?.employeeCode, 32).toUpperCase();
        const fullName = cleanText(req.body?.fullName, 80);
        const mobileNumber = normalizeIndianMobile(req.body?.mobileNumber);
        const department = cleanText(req.body?.department || 'General', 60) || 'General';
        const deviceLabel = cleanText(req.body?.deviceLabel || 'Mobile browser', 80) || 'Mobile browser';

        if (!employeeCode || !/^[A-Z0-9_-]{2,32}$/.test(employeeCode)) {
            return res.status(400).json({ error: 'Enter a valid employee code (letters, numbers, dashes or underscores).' });
        }
        if (!fullName || fullName.length < 2) {
            return res.status(400).json({ error: 'Enter your full name.' });
        }
        if (!mobileNumber) {
            return res.status(400).json({ error: 'Enter a valid 10-digit mobile number (starting with 6, 7, 8 or 9).' });
        }
        if (registerLimited(getClientIp(req))) {
            return res.status(429).json({ error: 'Too many phone requests from this network. Try again later.' });
        }

        const matchedStaff = await Staff.findOne({ employeeCode, active: true });
        const rawToken = generateOpaqueToken(32);
        const created = await Device.create({
            tokenHash: hashToken(rawToken),
            pairingCode: await generateUniquePairingCode(),
            staffId: matchedStaff ? matchedStaff._id : null,
            requestedCode: employeeCode,
            requestedName: fullName,
            requestedMobile: mobileNumber,
            requestedDepartment: department,
            deviceLabel,
            status: 'pending',
            lastSeenAt: new Date(),
        });

        const populated = await Device.findById(created._id).populate('staffId', STAFF_FIELDS);
        const payload = await buildStatusPayload(req, populated, config);
        return res.status(201).json({ ...payload, deviceToken: rawToken });
    });

    // Step 1 of a check-in when the phone has a passkey: checks the live QR now and returns a
    // one-time passkey challenge tied to that QR. The fingerprint prompt can then take a few
    // seconds without the QR expiring.
    router.post('/checkin/start', async (req, res) => {
        const ok = await approvedDeviceOrFail(req, res);
        if (!ok) return undefined;
        const { device, staff } = ok;

        const qr = await findLiveKioskToken(req.body?.qrToken, config);
        if (qr.error) return res.status(qr.error.status).json(qr.error);

        const passkey = await Passkey.findOne({ deviceId: device._id, staffId: staff._id });
        const state = passkeyState(device, config, Boolean(passkey));
        if (state.blocked) return res.status(403).json(PASSKEY_SETUP_ERROR);
        if (!state.needed) return res.json({ passkeyRequired: false });
        if (!state.configured) {
            return res.status(503).json({ error: 'Passkey check is not set up on the server.', code: 'PASSKEY_NOT_CONFIGURED' });
        }

        const options = await buildAuthenticationOptions(config, { credentialIds: [passkey.credentialId] });
        saveChallenge(device, 'checkin', options.challenge, qr.kioskDoc._id);
        await device.save();
        return res.json({ passkeyRequired: true, options });
    });

    router.post('/checkin', async (req, res) => {
        const ok = await approvedDeviceOrFail(req, res);
        if (!ok) return undefined;
        const { device, staff } = ok;

        const passkey = await Passkey.findOne({ deviceId: device._id, staffId: staff._id });
        const state = passkeyState(device, config, Boolean(passkey));
        if (state.blocked) return res.status(403).json(PASSKEY_SETUP_ERROR);

        let kioskDoc;
        let passkeyUsed = false;
        if (state.needed) {
            const pending = takeChallenge(device, 'checkin');
            await device.save();
            if (!pending || !req.body?.passkey) {
                return res.status(400).json({ error: 'Fingerprint check timed out. Scan the live QR again.', code: 'PASSKEY_CHALLENGE_EXPIRED' });
            }
            let verified = null;
            try {
                verified = await checkAuthentication(config, {
                    response: req.body.passkey,
                    expectedChallenge: pending.challenge,
                    passkey,
                });
            } catch (err) {
                verified = null;
            }
            if (!verified) {
                return res.status(403).json({ error: 'Fingerprint / face check failed on this phone. Try again.', code: 'PASSKEY_FAILED' });
            }
            passkey.counter = verified.newCounter;
            passkey.lastUsedAt = new Date();
            await passkey.save();
            kioskDoc = await KioskToken.findById(pending.qrTokenId);
            if (!kioskDoc) {
                return res.status(400).json({ error: 'This QR has expired. Scan the live QR shown now.', code: 'QR_INVALID_OR_EXPIRED' });
            }
            passkeyUsed = true;
        } else {
            const qr = await findLiveKioskToken(req.body?.qrToken, config);
            if (qr.error) return res.status(qr.error.status).json(qr.error);
            kioskDoc = qr.kioskDoc;
        }

        const settings = await getOrCreateClinicSettings(config);
        const presence = evaluatePresence({
            clientIp: getClientIp(req),
            settings,
            latitude: req.body?.latitude,
            longitude: req.body?.longitude,
            accuracyMeters: req.body?.accuracyMeters,
            isProduction: config.isProduction,
        });
        if (!presence.ok) {
            return res.status(presence.status).json({
                error: presence.error,
                code: presence.code,
                distanceMeters: presence.distanceMeters ?? null,
                radiusMeters: presence.radiusMeters ?? settings.radiusMeters,
            });
        }

        const now = new Date();
        const today = formatLocalDate(now, config.timeZone);
        const lastOverall = await AttendanceLog.findOne({ staffId: staff._id }).sort({ recordedAt: -1 });
        if (lastOverall && now.getTime() - lastOverall.recordedAt.getTime() < DOUBLE_SCAN_GUARD_MS) {
            const waitMs = DOUBLE_SCAN_GUARD_MS - (now.getTime() - lastOverall.recordedAt.getTime());
            const retryAfterSeconds = Math.max(1, Math.ceil(waitMs / 1000));
            const lastVerb = lastOverall.eventType === 'check_in' ? 'checked in' : 'checked out';
            return res.status(429).json({
                error: `Already ${lastVerb} just now. Wait ${retryAfterSeconds}s before scanning again.`,
                code: 'DOUBLE_SCAN_GUARD',
                retryAfterSeconds,
            });
        }

        const lastToday = await AttendanceLog.findOne({ staffId: staff._id, localDate: today }).sort({ recordedAt: -1 });
        const eventType = lastToday && lastToday.eventType === 'check_in' ? 'check_out' : 'check_in';

        const record = await AttendanceLog.create({
            staffId: staff._id,
            deviceId: device._id,
            qrTokenId: kioskDoc._id,
            eventType,
            presenceMethod: presence.presenceMethod,
            clientIp: presence.clientIp,
            distanceMeters: presence.distanceMeters,
            accuracyMeters: presence.accuracyMeters,
            latitude: presence.latitude,
            longitude: presence.longitude,
            passkeyUsed,
            recordedAt: now,
            localDate: today,
        });

        device.lastSeenAt = now;
        await device.save();

        return res.status(201).json({
            recorded: {
                id: String(record._id),
                eventType: record.eventType,
                presenceMethod: record.presenceMethod,
                distanceMeters: record.distanceMeters,
                passkeyUsed: record.passkeyUsed,
                recordedAt: record.recordedAt,
            },
            staff: { employeeCode: staff.employeeCode, fullName: staff.fullName, department: staff.department },
            today: await getTodaySummary(staff._id, config),
        });
    });

    // Passkey set-up on an approved phone: step 1, options for the phone's fingerprint / face lock.
    router.post('/passkey/register/options', async (req, res) => {
        const ok = await approvedDeviceOrFail(req, res);
        if (!ok) return undefined;
        const { device, staff } = ok;
        const state = passkeyState(device, config, false);
        if (state.mode === 'off') return res.status(400).json({ error: 'Passkeys are turned off.', code: 'PASSKEY_OFF' });
        if (!state.configured) {
            return res.status(503).json({ error: 'Passkey check is not set up on the server.', code: 'PASSKEY_NOT_CONFIGURED' });
        }
        const existing = await Passkey.find({ deviceId: device._id }).select('credentialId');
        const options = await buildRegistrationOptions(config, {
            staff,
            existingCredentialIds: existing.map((p) => p.credentialId),
        });
        saveChallenge(device, 'register', options.challenge);
        await device.save();
        return res.json({ options });
    });

    // Step 2: verify what the phone created and keep it as this phone's one passkey.
    router.post('/passkey/register/verify', async (req, res) => {
        const ok = await approvedDeviceOrFail(req, res);
        if (!ok) return undefined;
        const { device, staff } = ok;
        const pending = takeChallenge(device, 'register');
        await device.save();
        if (!pending || !req.body?.response) {
            return res.status(400).json({ error: 'Set-up timed out. Try again.', code: 'PASSKEY_CHALLENGE_EXPIRED' });
        }
        let info = null;
        try {
            info = await checkRegistration(config, { response: req.body.response, expectedChallenge: pending.challenge });
        } catch (err) {
            info = null;
        }
        if (!info) {
            return res.status(400).json({ error: 'Could not set up fingerprint / face lock. Try again.', code: 'PASSKEY_SETUP_FAILED' });
        }
        if (await Passkey.exists({ credentialId: info.credentialId, deviceId: { $ne: device._id } })) {
            return res.status(409).json({ error: 'This passkey is already linked to another phone.', code: 'PASSKEY_IN_USE' });
        }
        await Passkey.deleteMany({ deviceId: device._id });
        await Passkey.create({ deviceId: device._id, staffId: staff._id, ...info });
        device.passkeyHelpRequestedAt = null;
        await device.save();
        return res.status(201).json(await buildStatusPayload(req, device, config));
    });

    // The phone has no fingerprint / face lock: ask the admin for an exception (never automatic).
    router.post('/passkey/help', async (req, res) => {
        const ok = await approvedDeviceOrFail(req, res);
        if (!ok) return undefined;
        const { device } = ok;
        device.passkeyHelpRequestedAt = new Date();
        await device.save();
        return res.json(await buildStatusPayload(req, device, config));
    });

    return router;
}

module.exports = { createScanRouter };
