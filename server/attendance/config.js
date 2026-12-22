// Staff attendance (QR check-in) settings, read from server/.env.
// Every key is prefixed ATTENDANCE_ so nothing collides with the CRM's own keys.
const crypto = require('crypto');

function parsePositiveInt(raw, fallback) {
    const n = Number.parseInt(String(raw ?? ''), 10);
    return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parseNonNegativeInt(raw, fallback) {
    const n = Number.parseInt(String(raw ?? ''), 10);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function parseOptionalCoord(raw) {
    if (raw === undefined || raw === null || String(raw).trim() === '') return null;
    const n = Number.parseFloat(String(raw));
    return Number.isFinite(n) ? n : null;
}

function parseIpList(raw) {
    return String(raw ?? '')
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
}

// Same values Express accepts for 'trust proxy': false, true, a hop count, or names like "loopback".
function parseTrustProxy(raw) {
    const val = String(raw ?? '').trim();
    if (!val || val.toLowerCase() === 'false') return false;
    if (val.toLowerCase() === 'true') return true;
    if (/^\d+$/.test(val)) return Number.parseInt(val, 10);
    return val;
}

function loadAttendanceConfig(env = process.env) {
    const nodeEnv = String(env.NODE_ENV || 'development').trim() || 'development';
    const isProduction = nodeEnv === 'production';

    // QR codes are HMAC-signed. Use ATTENDANCE_QR_SECRET; if unset, derive one from JWT_SECRET
    // so QR tokens still differ from login tokens. Random per boot as a last resort.
    let qrSecret = String(env.ATTENDANCE_QR_SECRET || '').trim();
    if (!qrSecret && env.JWT_SECRET) {
        qrSecret = crypto.createHmac('sha256', String(env.JWT_SECRET)).update('newvenus-attendance-qr').digest('hex');
    }
    if (!qrSecret) {
        qrSecret = crypto.randomBytes(32).toString('hex');
    }

    // Loopback addresses are never allowed in production: behind a local proxy every request
    // would look like 127.0.0.1 and pass the Wi-Fi check.
    let allowedIps = parseIpList(env.ATTENDANCE_CLINIC_ALLOWED_IPS);
    if (allowedIps.length === 0 && nodeEnv === 'development') {
        allowedIps = ['127.0.0.1', '::1'];
    }

    // Passkey (fingerprint / face lock) on check-in.
    //   required (default): an approved phone must set up a passkey before it can check in,
    //                       unless the admin marks that phone "Allowed without passkey".
    //   optional: phones with a passkey must use it; phones without one can still check in.
    //   off: no passkeys.
    const modeRaw = String(env.ATTENDANCE_PASSKEY_MODE || 'required').trim().toLowerCase();
    const passkeyMode = ['required', 'optional', 'off'].includes(modeRaw) ? modeRaw : 'required';
    const scanBaseUrl = String(env.ATTENDANCE_SCAN_BASE_URL || env.FRONTEND_URL || '').trim().replace(/\/+$/, '');
    let baseHost = '';
    try { baseHost = scanBaseUrl ? new URL(scanBaseUrl).hostname : ''; } catch { baseHost = ''; }
    const rpId = String(env.ATTENDANCE_RP_ID || baseHost || (isProduction ? '' : 'localhost')).trim().toLowerCase();
    const extraOrigins = String(env.ATTENDANCE_RP_ORIGINS || '')
        .split(/[\s,;]+/).map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean);
    const rpOrigins = [...new Set([
        ...(scanBaseUrl ? [scanBaseUrl] : []),
        ...extraOrigins,
        ...(isProduction ? [] : ['http://localhost:5173', 'http://localhost:4173']),
    ])];

    return {
        nodeEnv,
        passkeyMode,
        rpId,
        rpName: String(env.ATTENDANCE_RP_NAME || 'New Venus Clinic Attendance').trim(),
        rpOrigins,
        isProduction,
        timeZone: String(env.ATTENDANCE_TIMEZONE || 'Asia/Kolkata').trim() || 'Asia/Kolkata',
        // Where the staff /scan page lives (the React client). QR codes point here.
        scanBaseUrl,
        trustProxy: parseTrustProxy(env.ATTENDANCE_TRUST_PROXY ?? (env.VERCEL ? '1' : 'loopback')),
        qrRotateSeconds: parsePositiveInt(env.ATTENDANCE_QR_ROTATE_SECONDS, 10),
        qrGraceSeconds: parseNonNegativeInt(env.ATTENDANCE_QR_GRACE_SECONDS, 5),
        qrSecret,
        clinicDefaults: {
            clinicName: String(env.ATTENDANCE_CLINIC_NAME || 'New Venus Clinic').trim() || 'New Venus Clinic',
            allowedIps,
            // Left empty on purpose: the admin sets the real clinic location in the Attendance tab.
            latitude: parseOptionalCoord(env.ATTENDANCE_CLINIC_LAT),
            longitude: parseOptionalCoord(env.ATTENDANCE_CLINIC_LNG),
            radiusMeters: parsePositiveInt(env.ATTENDANCE_CLINIC_RADIUS_METERS, 100),
        },
    };
}

module.exports = { loadAttendanceConfig };
