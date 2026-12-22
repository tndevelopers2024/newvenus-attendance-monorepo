// Unit tests for the attendance module that need no database.
// Run from server/: npm run test:attendance
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { isoCBOR, isoBase64URL } = require('@simplewebauthn/server/helpers');
const presence = require('../utils/presence');
const helpers = require('../utils/helpers');
const { loadAttendanceConfig } = require('../config');
const passkey = require('../utils/passkey');

const ORIGIN = 'https://newvenus-test.vercel.app';
const config = loadAttendanceConfig({
    NODE_ENV: 'production',
    JWT_SECRET: 'unit-test',
    ATTENDANCE_SCAN_BASE_URL: ORIGIN,
});

// A tiny software "phone" that creates and uses an ES256 passkey like a real platform authenticator.
function makeAuthenticator(rpId, { userVerified = true } = {}) {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = publicKey.export({ format: 'jwk' });
    const credId = crypto.randomBytes(16);
    const rpIdHash = crypto.createHash('sha256').update(rpId).digest();
    let counter = 0;
    const flags = (base) => base | (userVerified ? 0x04 : 0);
    const counterBytes = () => { const b = Buffer.alloc(4); b.writeUInt32BE(counter); return b; };

    return {
        create(options, origin = ORIGIN) {
            const cose = new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]);
            const coseBytes = Buffer.from(isoCBOR.encode(cose));
            const len = Buffer.alloc(2); len.writeUInt16BE(credId.length);
            const authData = Buffer.concat([rpIdHash, Buffer.from([flags(0x41)]), counterBytes(), Buffer.alloc(16), len, credId, coseBytes]);
            const attObj = Buffer.from(isoCBOR.encode(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]])));
            const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: options.challenge, origin, crossOrigin: false }));
            return {
                id: credId.toString('base64url'),
                rawId: credId.toString('base64url'),
                type: 'public-key',
                response: { clientDataJSON: clientData.toString('base64url'), attestationObject: attObj.toString('base64url'), transports: ['internal'] },
                clientExtensionResults: {},
                authenticatorAttachment: 'platform',
            };
        },
        get(options, origin = ORIGIN) {
            counter += 1;
            const authData = Buffer.concat([rpIdHash, Buffer.from([flags(0x01)]), counterBytes()]);
            const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: options.challenge, origin, crossOrigin: false }));
            const signed = Buffer.concat([authData, crypto.createHash('sha256').update(clientData).digest()]);
            const signature = crypto.sign('sha256', signed, privateKey);
            return {
                id: credId.toString('base64url'),
                rawId: credId.toString('base64url'),
                type: 'public-key',
                response: {
                    clientDataJSON: clientData.toString('base64url'),
                    authenticatorData: authData.toString('base64url'),
                    signature: signature.toString('base64url'),
                },
                clientExtensionResults: {},
                authenticatorAttachment: 'platform',
            };
        },
    };
}

const staff = { _id: 'staff-1', employeeCode: 'NV-001', fullName: 'Test Nurse' };

async function enroll(phone) {
    const options = await passkey.buildRegistrationOptions(config, { staff });
    const info = await passkey.checkRegistration(config, { response: phone.create(options), expectedChallenge: options.challenge });
    return { options, info };
}

test('config: production defaults are safe', () => {
    assert.equal(config.rpId, 'newvenus-test.vercel.app');
    assert.deepEqual(config.rpOrigins, [ORIGIN]);
    assert.equal(config.passkeyMode, 'required');
    assert.equal(config.clinicDefaults.allowedIps, undefined, 'no Wi-Fi IP list any more');
    assert.equal(config.clinicDefaults.latitude, null);
    const vercel = loadAttendanceConfig({ NODE_ENV: 'production', VERCEL: '1', JWT_SECRET: 'x' });
    assert.equal(vercel.trustProxy, 1);
    assert.equal(vercel.rpId, '', 'no RP ID in production without a base URL');
    assert.equal(passkey.isPasskeyConfigured(vercel), false);
});

test('presence: GPS only, the request IP never lets a scan through', () => {
    const s = { clinicName: 'NV', latitude: 13.0, longitude: 80.2, radiusMeters: 100 };
    const inside = presence.evaluatePresence({ clientIp: '1.1.1.1', settings: s, latitude: 13.0005, longitude: 80.2 });
    assert.equal(inside.ok, true);
    assert.equal(inside.presenceMethod, 'geo_radius');
    assert.equal(presence.evaluatePresence({ clientIp: '1.1.1.1', settings: s, latitude: 13.01, longitude: 80.2 }).code, 'OUT_OF_RADIUS');
    // Even a clinic-network or loopback IP needs GPS now.
    assert.equal(presence.evaluatePresence({ clientIp: '127.0.0.1', settings: s }).code, 'LOCATION_REQUIRED');
    assert.equal(presence.evaluatePresence({ clientIp: '192.168.1.5', settings: { ...s, allowedIps: ['192.168.1.0/24'] } }).code, 'LOCATION_REQUIRED');
    assert.equal(presence.evaluatePresence({ clientIp: '1.1.1.1', settings: { ...s, latitude: null } }).code, 'LOCATION_NOT_CONFIGURED');
});

test('helpers: IST date, mobile, QR token, CSV guard', () => {
    assert.equal(helpers.formatLocalDate(new Date('2026-12-22T19:00:00Z'), 'Asia/Kolkata'), '2026-12-23');
    assert.equal(helpers.normalizeIndianMobile('98401 12201'), '9840112201');
    assert.equal(helpers.extractLiveQrToken('https://x.in/scan?t=nv_abcdefghijklmnop'), 'nv_abcdefghijklmnop');
    assert.equal(helpers.csvCell('=1+1'), `"'=1+1"`);
});

test('passkey state: required mode blocks phones without passkey unless admin allows', () => {
    assert.deepEqual(
        (({ needed, blocked }) => ({ needed, blocked }))(passkey.passkeyState({}, config, false)),
        { needed: false, blocked: true }
    );
    assert.equal(passkey.passkeyState({}, config, true).needed, true);
    const exempt = passkey.passkeyState({ passkeyExempt: true }, config, false);
    assert.equal(exempt.blocked, false);
    assert.equal(exempt.needed, false);
    const optional = { ...config, passkeyMode: 'optional' };
    assert.equal(passkey.passkeyState({}, optional, false).blocked, false);
    assert.equal(passkey.passkeyState({}, optional, true).needed, true);
    assert.equal(passkey.passkeyState({}, { ...config, passkeyMode: 'off' }, true).needed, false);
});

test('challenge can be used once and expires', () => {
    const device = {};
    passkey.saveChallenge(device, 'checkin', 'abc', 'qr1');
    assert.equal(passkey.takeChallenge(device, 'register'), null, 'wrong type');
    passkey.saveChallenge(device, 'checkin', 'abc', 'qr1');
    assert.deepEqual(passkey.takeChallenge(device, 'checkin'), { challenge: 'abc', qrTokenId: 'qr1' });
    assert.equal(passkey.takeChallenge(device, 'checkin'), null, 'second use');
    passkey.saveChallenge(device, 'checkin', 'abc');
    device.webauthnChallengeExpiresAt = new Date(Date.now() - 1000);
    assert.equal(passkey.takeChallenge(device, 'checkin'), null, 'expired');
});

test('passkey: register then check in with fingerprint', async () => {
    const phone = makeAuthenticator(config.rpId);
    const { options, info } = await enroll(phone);
    assert.equal(options.authenticatorSelection.authenticatorAttachment, 'platform');
    assert.equal(options.authenticatorSelection.userVerification, 'required');
    assert.ok(info && info.credentialId && info.publicKey);

    const stored = { ...info };
    const auth = await passkey.buildAuthenticationOptions(config, { credentialIds: [stored.credentialId] });
    const ok = await passkey.checkAuthentication(config, { response: phone.get(auth), expectedChallenge: auth.challenge, passkey: stored });
    assert.ok(ok);
    assert.equal(ok.newCounter, 1);
});

test('passkey: wrong challenge, other phone, wrong site and no fingerprint all fail', async () => {
    const phone = makeAuthenticator(config.rpId);
    const { info } = await enroll(phone);
    const auth = await passkey.buildAuthenticationOptions(config, { credentialIds: [info.credentialId] });

    // Replayed / wrong challenge
    await assert.rejects(passkey.checkAuthentication(config, {
        response: phone.get({ challenge: 'b3RoZXItY2hhbGxlbmdl' }), expectedChallenge: auth.challenge, passkey: info,
    }));

    // A different phone's passkey is not this phone's credential
    const other = makeAuthenticator(config.rpId);
    assert.equal(await passkey.checkAuthentication(config, { response: other.get(auth), expectedChallenge: auth.challenge, passkey: info }), null);

    // A look-alike site
    await assert.rejects(passkey.checkAuthentication(config, {
        response: phone.get(auth, 'https://evil.example'), expectedChallenge: auth.challenge, passkey: info,
    }));

    // Phone that skipped fingerprint / face (no user verification)
    const noUv = makeAuthenticator(config.rpId, { userVerified: false });
    const reg = await passkey.buildRegistrationOptions(config, { staff });
    await assert.rejects(passkey.checkRegistration(config, { response: noUv.create(reg), expectedChallenge: reg.challenge }));
});

test('passkey: stored public key round-trips as base64url', async () => {
    const { info } = await enroll(makeAuthenticator(config.rpId));
    assert.ok(isoBase64URL.isBase64URL(info.publicKey));
});

test('staff delete: superadmin only, typed confirm must match code or name', () => {
    assert.equal(helpers.canDeleteStaff({ role: 'superadmin' }), true);
    assert.equal(helpers.canDeleteStaff({ role: 'admin' }), false);
    assert.equal(helpers.canDeleteStaff(null), false);
    const st = { employeeCode: 'NV-001', fullName: 'Mohana Venkatesh' };
    assert.equal(helpers.deleteConfirmMatches(st, 'nv-001'), true);
    assert.equal(helpers.deleteConfirmMatches(st, '  mohana   venkatesh '), true);
    assert.equal(helpers.deleteConfirmMatches(st, 'NV-002'), false);
    assert.equal(helpers.deleteConfirmMatches(st, ''), false);
    assert.equal(helpers.deleteConfirmMatches(st, undefined), false);
});
