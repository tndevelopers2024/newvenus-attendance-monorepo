// Staff attendance (QR check-in) module for the New Venus CRM.
// Mounted in server/index.js with: app.use('/api/attendance', require('./attendance'));
//
//   /api/attendance/admin/*  CRM login required (superadmin or admin), used by the Attendance tab
//   /api/attendance/scan/*   public, used by the staff /scan page (each phone has its own device token)
//
// Everything lives in its own attendance_* collections on the CRM's existing MongoDB connection.
const express = require('express');
const { protect, authorize } = require('../middleware/auth');
const { loadAttendanceConfig } = require('./config');
const { createAdminRouter } = require('./routes/admin');
const { createScanRouter } = require('./routes/scan');

const config = loadAttendanceConfig();

// A sub-app (not a plain router) so this module can set its own 'trust proxy' (for the
// request IP kept on each scan) without changing anything for the rest of the CRM.
const attendance = express();
attendance.set('trust proxy', config.trustProxy);
attendance.disable('x-powered-by');

attendance.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});

attendance.use('/scan', createScanRouter(config));
attendance.use('/admin', protect, authorize('superadmin', 'admin'), createAdminRouter(config));

attendance.use((req, res) => {
    res.status(404).json({ error: 'Attendance endpoint not found.' });
});

// eslint-disable-next-line no-unused-vars
attendance.use((err, req, res, next) => {
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON payload.' });
    const status = res.statusCode >= 400 ? res.statusCode : err?.status || 500;
    if (status >= 500) console.error('[attendance] Request error:', err);
    return res.status(status).json({
        error: status >= 500 ? 'Internal server error.' : err?.message || 'Request failed.',
        message: status >= 500 ? 'Internal server error.' : err?.message || 'Request failed.',
    });
});

module.exports = attendance;
module.exports.attendanceConfig = config;
