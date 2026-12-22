// Clinic presence check: clinic Wi-Fi IP allowlist first, then GPS within the clinic radius.
const net = require('net');

const EARTH_RADIUS_METERS = 6371000;

function normalizeIp(raw) {
    if (!raw) return '';
    let ip = String(raw).trim();
    const zoneIdx = ip.indexOf('%');
    if (zoneIdx >= 0) ip = ip.slice(0, zoneIdx);
    if (ip.toLowerCase().startsWith('::ffff:')) {
        const mapped = ip.slice(7);
        if (net.isIPv4(mapped)) return mapped;
    }
    return ip.toLowerCase();
}

function ipv4ToInt(ip) {
    const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function isValidIpOrCidr(entry) {
    const value = normalizeIp(entry);
    if (!value) return false;
    if (value.includes('/')) {
        const [addr, prefixRaw, extra] = value.split('/');
        if (extra !== undefined || !/^\d+$/.test(prefixRaw ?? '')) return false;
        const prefix = Number.parseInt(prefixRaw, 10);
        return net.isIPv4(addr) && prefix >= 0 && prefix <= 32;
    }
    return net.isIP(value) !== 0;
}

function isLoopbackEntry(entry) {
    const value = normalizeIp(entry);
    if (!value) return false;
    if (value === '::1') return true;
    const addr = value.split('/')[0];
    return addr.startsWith('127.');
}

function isIpInEntry(clientIp, entry) {
    const ip = normalizeIp(clientIp);
    const rule = normalizeIp(entry);
    if (!ip || !rule) return false;
    if (rule.includes('/')) {
        const [rangeIp, prefixRaw] = rule.split('/');
        const prefix = Number.parseInt(prefixRaw, 10);
        if (!net.isIPv4(ip) || !net.isIPv4(rangeIp) || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
            return false;
        }
        const ipNum = ipv4ToInt(ip);
        const rangeNum = ipv4ToInt(rangeIp);
        if (ipNum === null || rangeNum === null) return false;
        const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
        return ((ipNum & mask) >>> 0) === ((rangeNum & mask) >>> 0);
    }
    return ip === rule;
}

// req.ip honours the attendance app's 'trust proxy' setting (ATTENDANCE_TRUST_PROXY),
// so X-Forwarded-For is only believed when it comes from a trusted proxy.
function getClientIp(req) {
    return normalizeIp(req.ip || req.socket?.remoteAddress || '');
}

function effectiveAllowedIps(allowedIps, isProduction) {
    const list = Array.isArray(allowedIps) ? allowedIps : [];
    return isProduction ? list.filter((e) => !isLoopbackEntry(e)) : list;
}

function isIpAllowed(clientIp, allowedIps = [], isProduction = false) {
    const ip = normalizeIp(clientIp);
    const list = effectiveAllowedIps(allowedIps, isProduction);
    if (!ip || list.length === 0) return false;
    return list.some((entry) => isIpInEntry(ip, entry));
}

function haversineMeters(lat1, lng1, lat2, lng2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
        Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseCoordinatePair(rawLat, rawLng) {
    if (rawLat === undefined || rawLat === null || rawLat === '' || rawLng === undefined || rawLng === null || rawLng === '') {
        return null;
    }
    const lat = Number(rawLat);
    const lng = Number(rawLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return { lat, lng };
}

function isLocationConfigured(settings) {
    return (
        typeof settings.latitude === 'number' && Number.isFinite(settings.latitude) &&
        typeof settings.longitude === 'number' && Number.isFinite(settings.longitude)
    );
}

function evaluatePresence({ clientIp, settings, latitude, longitude, accuracyMeters, isProduction }) {
    const ip = normalizeIp(clientIp);

    if (isIpAllowed(ip, settings.allowedIps, isProduction)) {
        return { ok: true, presenceMethod: 'clinic_ip', clientIp: ip, distanceMeters: null, accuracyMeters: null, latitude: null, longitude: null };
    }

    if (!isLocationConfigured(settings)) {
        return {
            ok: false, status: 403, code: 'LOCATION_NOT_CONFIGURED', clientIp: ip, radiusMeters: settings.radiusMeters,
            error: 'Clinic location is not set yet. Ask the admin to set the clinic latitude and longitude.',
        };
    }

    const coords = parseCoordinatePair(latitude, longitude);
    if (!coords) {
        return {
            ok: false, status: 403, code: 'LOCATION_REQUIRED', clientIp: ip, radiusMeters: settings.radiusMeters,
            error: 'You are not on the clinic Wi-Fi. Allow location access so we can check you are at the clinic.',
        };
    }

    const distance = haversineMeters(settings.latitude, settings.longitude, coords.lat, coords.lng);
    const rounded = Math.round(distance);
    if (distance > settings.radiusMeters) {
        return {
            ok: false, status: 403, code: 'OUT_OF_RADIUS', clientIp: ip, distanceMeters: rounded, radiusMeters: settings.radiusMeters,
            error: `You are ${rounded} m from ${settings.clinicName}. Check-in needs you within ${settings.radiusMeters} m or on the clinic Wi-Fi.`,
        };
    }

    const acc = Number(accuracyMeters);
    return {
        ok: true, presenceMethod: 'geo_radius', clientIp: ip, distanceMeters: rounded,
        accuracyMeters: Number.isFinite(acc) && acc >= 0 ? Math.round(acc) : null,
        latitude: coords.lat, longitude: coords.lng,
    };
}

module.exports = {
    normalizeIp,
    isValidIpOrCidr,
    isLoopbackEntry,
    isIpAllowed,
    getClientIp,
    haversineMeters,
    evaluatePresence,
    isLocationConfigured,
};
