// Passkey (WebAuthn) helpers for staff check-in. The phone's fingerprint / face lock signs
// a one-time challenge, so a photo of the QR or a second phone isn't enough to check in.
const {
    generateRegistrationOptions,
    verifyRegistrationResponse,
    generateAuthenticationOptions,
    verifyAuthenticationResponse,
} = require('@simplewebauthn/server');
const { isoBase64URL } = require('@simplewebauthn/server/helpers');

const CHALLENGE_TTL_MS = 2 * 60 * 1000;

function isPasskeyConfigured(config) {
    return Boolean(config.passkeyMode !== 'off' && config.rpId && config.rpOrigins.length > 0);
}

// What the phone has to do before a scan counts.
//   needed: the check-in must carry a passkey signature from this phone
//   blocked: passkeys are required but this phone has none and no admin exception
function passkeyState(device, config, hasPasskey) {
    const mode = config.passkeyMode;
    const exempt = Boolean(device.passkeyExempt);
    const enrolled = Boolean(hasPasskey);
    let needed = false;
    let blocked = false;
    if (mode !== 'off' && !exempt) {
        if (enrolled) needed = true;
        else if (mode === 'required') blocked = true;
    }
    return {
        mode,
        configured: isPasskeyConfigured(config),
        enrolled,
        exempt,
        helpRequested: Boolean(device.passkeyHelpRequestedAt),
        needed,
        blocked,
    };
}

function saveChallenge(device, type, challenge, qrTokenId = null) {
    device.webauthnChallenge = challenge;
    device.webauthnChallengeType = type;
    device.webauthnChallengeExpiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);
    device.webauthnQrTokenId = qrTokenId;
}

// Returns the stored challenge if it matches the type and hasn't expired, and clears it
// so it can only be used once.
function takeChallenge(device, type) {
    const ok = device.webauthnChallenge
        && device.webauthnChallengeType === type
        && device.webauthnChallengeExpiresAt
        && device.webauthnChallengeExpiresAt.getTime() > Date.now();
    const result = ok ? { challenge: device.webauthnChallenge, qrTokenId: device.webauthnQrTokenId } : null;
    device.webauthnChallenge = null;
    device.webauthnChallengeType = null;
    device.webauthnChallengeExpiresAt = null;
    device.webauthnQrTokenId = null;
    return result;
}

async function buildRegistrationOptions(config, { staff, existingCredentialIds = [] }) {
    return generateRegistrationOptions({
        rpName: config.rpName,
        rpID: config.rpId,
        userName: staff.employeeCode,
        userDisplayName: staff.fullName,
        userID: new TextEncoder().encode(String(staff._id)),
        attestationType: 'none',
        excludeCredentials: existingCredentialIds.map((id) => ({ id })),
        authenticatorSelection: {
            authenticatorAttachment: 'platform', // the phone itself, not a USB key or another phone
            residentKey: 'preferred',
            userVerification: 'required', // fingerprint, face or screen lock every time
        },
        timeout: 60000,
    });
}

async function checkRegistration(config, { response, expectedChallenge }) {
    const verification = await verifyRegistrationResponse({
        response,
        expectedChallenge,
        expectedOrigin: config.rpOrigins,
        expectedRPID: config.rpId,
        requireUserVerification: true,
    });
    if (!verification.verified || !verification.registrationInfo) return null;
    const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
    return {
        credentialId: credential.id,
        publicKey: isoBase64URL.fromBuffer(credential.publicKey),
        counter: credential.counter || 0,
        transports: credential.transports || response?.response?.transports || [],
        deviceType: credentialDeviceType || '',
        backedUp: Boolean(credentialBackedUp),
    };
}

async function buildAuthenticationOptions(config, { credentialIds }) {
    return generateAuthenticationOptions({
        rpID: config.rpId,
        allowCredentials: credentialIds.map((id) => ({ id })),
        userVerification: 'required',
        timeout: 60000,
    });
}

async function checkAuthentication(config, { response, expectedChallenge, passkey }) {
    if (!response || response.id !== passkey.credentialId) return null;
    const verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge,
        expectedOrigin: config.rpOrigins,
        expectedRPID: config.rpId,
        requireUserVerification: true,
        credential: {
            id: passkey.credentialId,
            publicKey: isoBase64URL.toBuffer(passkey.publicKey),
            counter: passkey.counter || 0,
            transports: passkey.transports || [],
        },
    });
    if (!verification.verified) return null;
    return { newCounter: verification.authenticationInfo.newCounter };
}

module.exports = {
    CHALLENGE_TTL_MS,
    isPasskeyConfigured,
    passkeyState,
    saveChallenge,
    takeChallenge,
    buildRegistrationOptions,
    checkRegistration,
    buildAuthenticationOptions,
    checkAuthentication,
};
