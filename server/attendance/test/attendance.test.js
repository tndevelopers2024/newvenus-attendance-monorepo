// Unit tests for the attendance module that need no database.
// Run from server/: npm run test:attendance
const test = require('node:test');
const assert = require('node:assert/strict');
const presence = require('../utils/presence');
const helpers = require('../utils/helpers');
const { loadAttendanceConfig } = require('../config');

const ORIGIN = 'https://newvenus-test.vercel.app';
const config = loadAttendanceConfig({
    NODE_ENV: 'production',
    JWT_SECRET: 'unit-test',
    ATTENDANCE_SCAN_BASE_URL: ORIGIN,
});

test('config: production defaults are safe', () => {
    assert.equal(config.scanBaseUrl, ORIGIN);
    assert.equal(config.passkeyMode, undefined, 'no passkey settings any more');
    assert.equal(config.clinicDefaults.allowedIps, undefined, 'no Wi-Fi IP list any more');
    assert.equal(config.clinicDefaults.latitude, null);
    const vercel = loadAttendanceConfig({ NODE_ENV: 'production', VERCEL: '1', JWT_SECRET: 'x' });
    assert.equal(vercel.trustProxy, 1);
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
