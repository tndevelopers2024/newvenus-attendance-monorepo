const crypto = require('crypto');

function hashToken(raw) {
    return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

function generateOpaqueToken(bytes = 24) {
    return crypto.randomBytes(bytes).toString('base64url');
}

function generatePairingCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = crypto.randomBytes(4);
    let code = '';
    for (let i = 0; i < 4; i++) code += alphabet[bytes[i] % alphabet.length];
    return `NV-${code}`;
}

// Accepts the raw QR text (a /scan?t=... link) or the bare token.
function extractLiveQrToken(rawInput) {
    const trimmed = String(rawInput ?? '').trim();
    if (!trimmed) return null;
    let candidate = trimmed;
    if (trimmed.includes('://') || trimmed.includes('?')) {
        try {
            const parsed = new URL(trimmed, 'http://localhost');
            const fromQuery = parsed.searchParams.get('t');
            if (fromQuery) candidate = fromQuery.trim();
        } catch {
            return null;
        }
    }
    return /^nv_[A-Za-z0-9_-]{12,}$/.test(candidate) ? candidate : null;
}

function cleanText(value, maxLen = 120) {
    return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function normalizeIndianMobile(raw) {
    const compact = String(raw ?? '').replace(/[\s-]/g, '');
    return /^[6-9]\d{9}$/.test(compact) ? compact : null;
}

// CSV cell with spreadsheet formula injection guard.
function csvCell(value) {
    let str = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
    return `"${str.replace(/"/g, '""')}"`;
}

// YYYY-MM-DD in the clinic's time zone (default Asia/Kolkata), so a server running in UTC
// still files a 9 PM IST scan under the right day.
function formatLocalDate(date, timeZone) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(date);
    const get = (type) => parts.find((p) => p.type === type)?.value;
    return `${get('year')}-${get('month')}-${get('day')}`;
}

// Permanent staff delete: only a superadmin, and only after typing the staff's
// employee code or full name exactly (case and extra spaces ignored).
function canDeleteStaff(user) {
    return Boolean(user && user.role === 'superadmin');
}

function deleteConfirmMatches(staff, typed) {
    const norm = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    const t = norm(typed);
    return Boolean(t) && (t === norm(staff.employeeCode) || t === norm(staff.fullName));
}

module.exports = {
    canDeleteStaff,
    deleteConfirmMatches,
    hashToken,
    generateOpaqueToken,
    generatePairingCode,
    extractLiveQrToken,
    cleanText,
    normalizeIndianMobile,
    csvCell,
    formatLocalDate,
};
