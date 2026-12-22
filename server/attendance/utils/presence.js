// Clinic presence check: the phone's GPS location must be within the clinic radius.
// (The clinic Wi-Fi IP check was removed on 22 Dec 2026; GPS is the only check.)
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

// Only kept for the audit trail on each scan. req.ip honours ATTENDANCE_TRUST_PROXY.
function getClientIp(req) {
    return normalizeIp(req.ip || req.socket?.remoteAddress || '');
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

function evaluatePresence({ clientIp, settings, latitude, longitude, accuracyMeters }) {
    const ip = normalizeIp(clientIp);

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
            error: 'Allow location access so we can check you are at the clinic.',
        };
    }

    const distance = haversineMeters(settings.latitude, settings.longitude, coords.lat, coords.lng);
    const rounded = Math.round(distance);
    if (distance > settings.radiusMeters) {
        return {
            ok: false, status: 403, code: 'OUT_OF_RADIUS', clientIp: ip, distanceMeters: rounded, radiusMeters: settings.radiusMeters,
            error: `You are ${rounded} m from ${settings.clinicName}. Check-in needs you within ${settings.radiusMeters} m.`,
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
    getClientIp,
    haversineMeters,
    evaluatePresence,
    isLocationConfigured,
};
