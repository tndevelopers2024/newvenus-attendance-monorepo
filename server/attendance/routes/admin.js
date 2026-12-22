// Admin routes for the Attendance tab. Mounted behind the CRM's own login
// (protect + authorize('superadmin', 'admin')), so there is no second login system.
const express = require('express');
const mongoose = require('mongoose');
const QRCode = require('qrcode');
const { AttendanceLog, Device, Passkey, Staff } = require('../models');
const {
    canDeleteStaff, cleanText, csvCell, deleteConfirmMatches, formatLocalDate, normalizeIndianMobile,
} = require('../utils/helpers');
const { logAction } = require('../../utils/logger');
const {
    getOrCreateActiveKioskToken,
    getOrCreateClinicSettings,
    rotateKioskToken,
} = require('../utils/service');

// The QR points at the React client's /scan page. ATTENDANCE_SCAN_BASE_URL (or FRONTEND_URL)
// wins; otherwise use the admin browser's Origin, which is the client's own address.
function scanOrigin(req, config) {
    if (config.scanBaseUrl) return config.scanBaseUrl;
    const origin = String(req.headers.origin || '').split(',')[0].trim();
    if (/^https?:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(origin)) return origin;
    return 'http://localhost:5173';
}

function serializeDevice(doc, extras = {}) {
    const staff = doc.staffId && typeof doc.staffId === 'object' ? doc.staffId : null;
    const reviewer = doc.reviewedBy && typeof doc.reviewedBy === 'object' ? doc.reviewedBy : null;
    return {
        id: String(doc._id),
        pairingCode: doc.pairingCode,
        staffId: staff ? String(staff._id) : doc.staffId ? String(doc.staffId) : null,
        employeeCode: staff?.employeeCode ?? doc.requestedCode,
        staffName: staff?.fullName ?? doc.requestedName,
        mobileNumber: staff?.mobileNumber || doc.requestedMobile || '',
        department: staff?.department ?? doc.requestedDepartment,
        deviceLabel: doc.deviceLabel,
        status: doc.status,
        reviewNote: doc.reviewNote ?? null,
        reviewedByName: reviewer?.name ?? null,
        reviewedAt: doc.reviewedAt ?? null,
        createdAt: doc.createdAt,
        lastSeenAt: doc.lastSeenAt,
        passkeyEnrolled: Boolean(extras.passkeyIds && extras.passkeyIds.has(String(doc._id))),
        passkeyExempt: Boolean(doc.passkeyExempt),
        passkeyHelpRequested: Boolean(doc.passkeyHelpRequestedAt),
        // For a pending phone: the staff member's phone that approving this one would replace.
        replacesPhone: extras.activeByStaff ? (extras.activeByStaff.get(String(doc._id)) || null) : null,
    };
}

// Adds passkey status and "replaces active phone" info for a list of phones.
async function deviceExtras(docs) {
    const ids = docs.map((d) => d._id);
    const passkeys = ids.length ? await Passkey.find({ deviceId: { $in: ids } }).select('deviceId') : [];
    const passkeyIds = new Set(passkeys.map((p) => String(p.deviceId)));

    const activeByStaff = new Map();
    const pending = docs.filter((d) => d.status === 'pending');
    if (pending.length) {
        const codes = [...new Set(pending.map((d) => d.requestedCode))];
        const staffByCode = await Staff.find({ employeeCode: { $in: codes } }).select('_id employeeCode');
        const staffIdFor = (d) => {
            if (d.staffId) return String(d.staffId._id || d.staffId);
            const st = staffByCode.find((x) => x.employeeCode === d.requestedCode);
            return st ? String(st._id) : null;
        };
        const staffIds = [...new Set(pending.map(staffIdFor).filter(Boolean))];
        const active = staffIds.length
            ? await Device.find({ staffId: { $in: staffIds }, status: 'approved' }).select('staffId pairingCode deviceLabel lastSeenAt')
            : [];
        for (const d of pending) {
            const sid = staffIdFor(d);
            const phone = sid ? active.find((a) => String(a.staffId) === sid) : null;
            if (phone) {
                activeByStaff.set(String(d._id), {
                    pairingCode: phone.pairingCode,
                    deviceLabel: phone.deviceLabel,
                    lastSeenAt: phone.lastSeenAt,
                });
            }
        }
    }
    return { passkeyIds, activeByStaff };
}

async function serializeDevices(docs) {
    const extras = await deviceExtras(docs);
    return docs.map((d) => serializeDevice(d, extras));
}

function serializeLog(doc) {
    const staff = doc.staffId && typeof doc.staffId === 'object' ? doc.staffId : null;
    const device = doc.deviceId && typeof doc.deviceId === 'object' ? doc.deviceId : null;
    return {
        id: String(doc._id),
        staffId: staff ? String(staff._id) : doc.staffId ? String(doc.staffId) : null,
        eventType: doc.eventType,
        presenceMethod: doc.presenceMethod,
        clientIp: doc.clientIp || '',
        distanceMeters: doc.distanceMeters ?? null,
        accuracyMeters: doc.accuracyMeters ?? null,
        latitude: doc.latitude ?? null,
        longitude: doc.longitude ?? null,
        passkeyUsed: Boolean(doc.passkeyUsed),
        recordedAt: doc.recordedAt,
        localDate: doc.localDate,
        employeeCode: staff?.employeeCode ?? doc.deletedStaff?.employeeCode ?? '—',
        staffName: staff?.fullName ?? (doc.deletedStaff ? `${doc.deletedStaff.fullName} (deleted)` : 'Removed staff'),
        mobileNumber: staff?.mobileNumber || doc.deletedStaff?.mobileNumber || '',
        department: staff?.department ?? doc.deletedStaff?.department ?? '—',
        staffDeleted: !staff && Boolean(doc.deletedStaff),
        deviceLabel: device?.deviceLabel ?? 'Removed phone',
        pairingCode: device?.pairingCode ?? null,
    };
}

async function serializeKiosk(req, tokenDoc, config, size = 240) {
    const origin = scanOrigin(req, config);
    const scanUrl = `${origin}/scan?t=${encodeURIComponent(tokenDoc.token)}`;
    const qrSvg = await QRCode.toString(scanUrl, {
        type: 'svg',
        width: size,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: {
            dark: '#080C2E',
            light: '#FFFFFF',
        },
    });
    return {
        token: tokenDoc.token,
        slot: tokenDoc.slot,
        windowStart: tokenDoc.windowStart,
        rotatesAt: tokenDoc.rotatesAt,
        expiresAt: tokenDoc.expiresAt,
        rotateSeconds: config.qrRotateSeconds,
        graceSeconds: config.qrGraceSeconds,
        scanUrl,
        qrSvg,
    };
}

function serializePresenceSettings(doc) {
    const locationConfigured =
        typeof doc.latitude === 'number' &&
        Number.isFinite(doc.latitude) &&
        typeof doc.longitude === 'number' &&
        Number.isFinite(doc.longitude);
    return {
        clinicName: doc.clinicName,
        latitude: locationConfigured ? doc.latitude : null,
        longitude: locationConfigured ? doc.longitude : null,
        locationConfigured,
        radiusMeters: doc.radiusMeters,
        updatedAt: doc.updatedAt,
    };
}

function isValidObjectId(id) {
    return mongoose.Types.ObjectId.isValid(String(id ?? ''));
}

function createAdminRouter(config) {
    const router = express.Router();

    router.get('/overview', async (req, res) => {
        const today = formatLocalDate(new Date(), config.timeZone);
        const [
            presentStaffIds,
            checkedOutStaffIds,
            pendingApprovals,
            approvedDevices,
            totalStaff,
            pendingDocs,
            todayLogs,
            kioskDoc,
            settingsDoc,
        ] = await Promise.all([
            AttendanceLog.distinct('staffId', { localDate: today, eventType: 'check_in' }),
            AttendanceLog.distinct('staffId', { localDate: today, eventType: 'check_out' }),
            Device.countDocuments({ status: 'pending' }),
            Device.countDocuments({ status: 'approved' }),
            Staff.countDocuments({ active: true }),
            Device.find({ status: 'pending' })
                .populate('staffId', 'employeeCode fullName mobileNumber department')
                .populate('reviewedBy', 'name')
                .sort({ createdAt: -1 })
                .limit(25),
            AttendanceLog.find({ localDate: today })
                .populate('staffId', 'employeeCode fullName mobileNumber department')
                .populate('deviceId', 'deviceLabel pairingCode')
                .sort({ recordedAt: -1 })
                .limit(30),
            getOrCreateActiveKioskToken(config, req.user._id),
            getOrCreateClinicSettings(config),
        ]);

        return res.json({
            today,
            metrics: {
                presentToday: presentStaffIds.length,
                checkedOutToday: checkedOutStaffIds.length,
                pendingApprovals,
                approvedDevices,
                totalStaff,
            },
            pendingDevices: await serializeDevices(pendingDocs),
            recentAttendance: todayLogs.map(serializeLog),
            kiosk: await serializeKiosk(req, kioskDoc, config, 224),
            presence: serializePresenceSettings(settingsDoc),
        });
    });

    router.get('/devices', async (req, res) => {
        const statusFilter = cleanText(req.query.status ?? 'all', 20);
        const filter = ['pending', 'approved', 'revoked'].includes(statusFilter)
            ? { status: statusFilter }
            : {};

        const docs = await Device.find(filter)
            .populate('staffId', 'employeeCode fullName mobileNumber department')
            .populate('reviewedBy', 'name')
            .sort({ createdAt: -1 });

        const order = { pending: 0, approved: 1, revoked: 2 };
        docs.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));

        return res.json({ devices: await serializeDevices(docs) });
    });

    router.post('/devices/:id/:action', async (req, res) => {
        const { id, action } = req.params;
        if (!['approve', 'revoke', 'pending', 'allow-no-passkey', 'require-passkey', 'reset-passkey'].includes(action)) {
            return res.status(404).json({ error: 'Unknown device action.' });
        }
        if (!isValidObjectId(id)) {
            return res.status(404).json({ error: 'Phone request not found.' });
        }

        const device = await Device.findById(id);
        if (!device) {
            return res.status(404).json({ error: 'Phone request not found.' });
        }

        const reviewNote = cleanText(req.body?.reviewNote, 200) || null;
        if (action === 'approve') {
            let staffId = device.staffId;
            if (!staffId) {
                let staffDoc = await Staff.findOne({ employeeCode: device.requestedCode });
                if (!staffDoc) {
                    staffDoc = await Staff.create({
                        employeeCode: device.requestedCode,
                        fullName: device.requestedName,
                        mobileNumber: device.requestedMobile || '',
                        department: device.requestedDepartment || 'General',
                        roleTitle: '',
                        active: true,
                    });
                } else if (!staffDoc.mobileNumber && device.requestedMobile) {
                    staffDoc.mobileNumber = device.requestedMobile;
                    await staffDoc.save();
                }
                staffId = staffDoc._id;
            } else if (device.requestedMobile) {
                const linked = await Staff.findById(staffId);
                if (linked && !linked.mobileNumber) {
                    linked.mobileNumber = device.requestedMobile;
                    await linked.save();
                }
            }
            device.staffId = staffId;
            device.status = 'approved';
            device.reviewNote = reviewNote ?? 'Approved via admin dashboard';
        } else if (action === 'allow-no-passkey' || action === 'require-passkey' || action === 'reset-passkey') {
            if (device.status !== 'approved') {
                return res.status(400).json({ error: 'Approve this phone first.' });
            }
            if (action === 'allow-no-passkey') {
                device.passkeyExempt = true;
                device.passkeyExemptBy = req.user._id;
                device.passkeyExemptAt = new Date();
                device.passkeyHelpRequestedAt = null;
            } else if (action === 'require-passkey') {
                device.passkeyExempt = false;
                device.passkeyExemptBy = null;
                device.passkeyExemptAt = null;
            } else {
                await Passkey.deleteMany({ deviceId: device._id });
            }
            await device.save();
            const updated = await Device.findById(device._id)
                .populate('staffId', 'employeeCode fullName mobileNumber department')
                .populate('reviewedBy', 'name');
            return res.json({ device: (await serializeDevices([updated]))[0] });
        } else if (action === 'revoke') {
            device.status = 'revoked';
            device.reviewNote = reviewNote ?? 'Revoked via admin dashboard';
        } else {
            device.status = 'pending';
            device.reviewNote = reviewNote;
        }

        device.reviewedBy = req.user._id;
        device.reviewedAt = new Date();
        await device.save();

        // One active phone per staff member: approving this phone revokes the older ones.
        let replaced = [];
        if (action === 'approve') {
            const others = await Device.find({ staffId: device.staffId, status: 'approved', _id: { $ne: device._id } });
            for (const old of others) {
                old.status = 'revoked';
                old.reviewNote = `Replaced by new phone ${device.pairingCode}`;
                old.reviewedBy = req.user._id;
                old.reviewedAt = new Date();
                old.webauthnChallenge = null;
                old.webauthnChallengeType = null;
                old.webauthnChallengeExpiresAt = null;
                old.webauthnQrTokenId = null;
                await old.save();
                replaced.push(old.pairingCode);
            }
        }

        const populated = await Device.findById(device._id)
            .populate('staffId', 'employeeCode fullName mobileNumber department')
            .populate('reviewedBy', 'name');

        return res.json({ device: (await serializeDevices([populated]))[0], replacedPhones: replaced });
    });

    router.get('/staff', async (req, res) => {
        const q = cleanText(req.query.q ?? '', 80).toLowerCase();
        const [staffDocs, deviceAgg, lastPunchAgg] = await Promise.all([
            Staff.find().sort({ active: -1, fullName: 1 }),
            Device.aggregate([
                { $match: { staffId: { $ne: null }, status: { $in: ['approved', 'pending'] } } },
                {
                    $group: {
                        _id: { staffId: '$staffId', status: '$status' },
                        count: { $sum: 1 },
                    },
                },
            ]),
            AttendanceLog.aggregate([
                { $group: { _id: '$staffId', lastPunchAt: { $max: '$recordedAt' } } },
            ]),
        ]);

        const approvedMap = new Map();
        const pendingMap = new Map();
        for (const row of deviceAgg) {
            const key = String(row._id.staffId);
            if (row._id.status === 'approved') approvedMap.set(key, row.count);
            if (row._id.status === 'pending') pendingMap.set(key, row.count);
        }
        const lastPunchMap = new Map(lastPunchAgg.map((r) => [String(r._id), r.lastPunchAt]));

        const filtered = q
            ? staffDocs.filter(
                    (s) =>
                        s.fullName.toLowerCase().includes(q) ||
                        s.employeeCode.toLowerCase().includes(q) ||
                        (s.mobileNumber || '').toLowerCase().includes(q) ||
                        s.department.toLowerCase().includes(q)
                )
            : staffDocs;

        return res.json({
            staff: filtered.map((s) => {
                const key = String(s._id);
                return {
                    id: key,
                    employeeCode: s.employeeCode,
                    fullName: s.fullName,
                    mobileNumber: s.mobileNumber || '',
                    department: s.department,
                    roleTitle: s.roleTitle || '',
                    active: Boolean(s.active),
                    approvedPhoneCount: approvedMap.get(key) ?? 0,
                    pendingPhoneCount: pendingMap.get(key) ?? 0,
                    lastPunchAt: lastPunchMap.get(key) ?? null,
                    createdAt: s.createdAt,
                };
            }),
        });
    });

    router.post('/staff', async (req, res) => {
        const employeeCode = cleanText(req.body?.employeeCode, 32).toUpperCase();
        const fullName = cleanText(req.body?.fullName, 80);
        const mobileNumber = normalizeIndianMobile(req.body?.mobileNumber);
        const department = cleanText(req.body?.department || 'General', 60) || 'General';
        const roleTitle = cleanText(req.body?.roleTitle || '', 80);

        if (!employeeCode || !/^[A-Z0-9_-]{2,32}$/.test(employeeCode)) {
            return res.status(400).json({
                error: 'Employee code must be 2–32 characters (letters, numbers, dashes, or underscores).',
            });
        }
        if (!fullName || fullName.length < 2) {
            return res.status(400).json({ error: 'Enter the staff member’s full name.' });
        }
        if (!mobileNumber) {
            return res.status(400).json({
                error: 'Enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9).',
            });
        }
        if (await Staff.exists({ employeeCode })) {
            return res.status(409).json({ error: `Employee code ${employeeCode} already exists.` });
        }

        const created = await Staff.create({
            employeeCode,
            fullName,
            mobileNumber,
            department,
            roleTitle,
            active: true,
        });

        return res.status(201).json({
            staff: {
                id: String(created._id),
                employeeCode: created.employeeCode,
                fullName: created.fullName,
                mobileNumber: created.mobileNumber,
                department: created.department,
                roleTitle: created.roleTitle,
                active: created.active,
                approvedPhoneCount: 0,
                pendingPhoneCount: 0,
                lastPunchAt: null,
                createdAt: created.createdAt,
            },
        });
    });

    router.get('/staff/:id/detail', async (req, res) => {
        if (!isValidObjectId(req.params.id)) {
            return res.status(404).json({ error: 'Staff member not found.' });
        }
        const staff = await Staff.findById(req.params.id);
        if (!staff) {
            return res.status(404).json({ error: 'Staff member not found.' });
        }

        const [deviceDocs, logDocs] = await Promise.all([
            Device.find({ staffId: staff._id })
                .populate('staffId', 'employeeCode fullName mobileNumber department')
                .populate('reviewedBy', 'name')
                .sort({ createdAt: -1 }),
            AttendanceLog.find({ staffId: staff._id })
                .populate('staffId', 'employeeCode fullName mobileNumber department')
                .populate('deviceId', 'deviceLabel pairingCode')
                .sort({ recordedAt: -1 })
                .limit(500),
        ]);

        const logsAsc = [...logDocs].reverse();
        const dailyMap = new Map();
        let totalCheckIns = 0;
        let totalCheckOuts = 0;
        let clinicIpCount = 0;
        let geoRadiusCount = 0;

        for (const log of logsAsc) {
            if (log.eventType === 'check_in') totalCheckIns += 1;
            else totalCheckOuts += 1;
            if (log.presenceMethod === 'clinic_ip') clinicIpCount += 1;
            else geoRadiusCount += 1;

            if (!dailyMap.has(log.localDate)) {
                dailyMap.set(log.localDate, {
                    date: log.localDate,
                    firstIn: null,
                    lastOut: null,
                    punchCount: 0,
                    workedMs: 0,
                    openInMs: null,
                    methods: new Set(),
                });
            }
            const day = dailyMap.get(log.localDate);
            day.punchCount += 1;
            day.methods.add(log.presenceMethod);
            const ts = new Date(log.recordedAt).getTime();

            if (log.eventType === 'check_in') {
                if (!day.firstIn) day.firstIn = log.recordedAt;
                if (day.openInMs === null) day.openInMs = ts;
            } else {
                day.lastOut = log.recordedAt;
                if (day.openInMs !== null && ts > day.openInMs) {
                    day.workedMs += ts - day.openInMs;
                    day.openInMs = null;
                }
            }
        }

        const daily = [...dailyMap.values()]
            .sort((a, b) => b.date.localeCompare(a.date))
            .map((d) => ({
                date: d.date,
                firstIn: d.firstIn,
                lastOut: d.lastOut,
                punchCount: d.punchCount,
                workedMinutes: Math.round(d.workedMs / 60000),
                methods: [...d.methods],
            }));

        const totalWorkedMinutes = daily.reduce((sum, d) => sum + d.workedMinutes, 0);
        const lastPunch = logDocs[0] ?? null;

        return res.json({
            staff: {
                id: String(staff._id),
                employeeCode: staff.employeeCode,
                fullName: staff.fullName,
                mobileNumber: staff.mobileNumber || '',
                department: staff.department,
                roleTitle: staff.roleTitle || '',
                active: Boolean(staff.active),
                createdAt: staff.createdAt,
            },
            summary: {
                daysPresent: daily.length,
                totalCheckIns,
                totalCheckOuts,
                clinicIpCount,
                geoRadiusCount,
                totalWorkedMinutes,
                lastPunchAt: lastPunch ? lastPunch.recordedAt : null,
                currentlyIn: Boolean(lastPunch && lastPunch.eventType === 'check_in'),
            },
            daily,
            devices: await serializeDevices(deviceDocs),
            logs: logDocs.map(serializeLog),
        });
    });

    // Permanent delete: removes the staff member, their phones and passkeys. Attendance history is
    // kept: each record gets a copy of the name and employee code, so reports still show who it was.
    // Superadmin only, and the request must carry the employee code or full name typed by the admin.
    router.delete('/staff/:id', async (req, res) => {
        if (!canDeleteStaff(req.user)) {
            return res.status(403).json({ error: 'Only a superadmin can delete staff permanently.' });
        }
        if (!isValidObjectId(req.params.id)) {
            return res.status(404).json({ error: 'Staff member not found.' });
        }
        const staff = await Staff.findById(req.params.id);
        if (!staff) {
            return res.status(404).json({ error: 'Staff member not found.' });
        }
        if (!deleteConfirmMatches(staff, req.body?.confirm)) {
            return res.status(400).json({ error: `Type ${staff.employeeCode} to confirm.`, code: 'CONFIRM_MISMATCH' });
        }

        const devices = await Device.find({
            $or: [{ staffId: staff._id }, { staffId: null, requestedCode: staff.employeeCode }],
        }).select('_id');
        const deviceIds = devices.map((d) => d._id);
        const logs = await AttendanceLog.updateMany(
            { staffId: staff._id },
            {
                $set: {
                    deletedStaff: {
                        id: String(staff._id),
                        employeeCode: staff.employeeCode,
                        fullName: staff.fullName,
                        department: staff.department,
                        mobileNumber: staff.mobileNumber || '',
                        deletedAt: new Date(),
                    },
                },
            }
        );
        const [passkeys, phones] = await Promise.all([
            Passkey.deleteMany({ $or: [{ staffId: staff._id }, { deviceId: { $in: deviceIds } }] }),
            Device.deleteMany({ _id: { $in: deviceIds } }),
        ]);
        await Staff.deleteOne({ _id: staff._id });

        const counts = {
            attendanceRecordsKept: logs.modifiedCount || 0,
            phones: phones.deletedCount || 0,
            passkeys: passkeys.deletedCount || 0,
        };
        await logAction({
            user: req.user,
            action: 'Delete Staff (Attendance)',
            resource: 'Staff Attendance',
            details: `Permanently deleted staff ${staff.employeeCode} (${staff.fullName}): ${counts.phones} phones, ${counts.passkeys} passkeys removed; ${counts.attendanceRecordsKept} attendance records kept`,
            req,
        });
        return res.json({ deleted: { employeeCode: staff.employeeCode, fullName: staff.fullName }, counts });
    });

    router.patch('/staff/:id', async (req, res) => {
        if (!isValidObjectId(req.params.id)) {
            return res.status(404).json({ error: 'Staff member not found.' });
        }
        const staff = await Staff.findById(req.params.id);
        if (!staff) {
            return res.status(404).json({ error: 'Staff member not found.' });
        }

        if (req.body?.fullName !== undefined) {
            const name = cleanText(req.body.fullName, 80);
            if (name.length < 2) return res.status(400).json({ error: 'Full name cannot be empty.' });
            staff.fullName = name;
        }
        if (req.body?.mobileNumber !== undefined) {
            const rawMob = String(req.body.mobileNumber ?? '').trim();
            if (rawMob) {
                const normalized = normalizeIndianMobile(rawMob);
                if (!normalized) {
                    return res.status(400).json({
                        error: 'Enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9).',
                    });
                }
                staff.mobileNumber = normalized;
            } else {
                staff.mobileNumber = '';
            }
        }
        if (req.body?.department !== undefined) {
            staff.department = cleanText(req.body.department, 60) || 'General';
        }
        if (req.body?.roleTitle !== undefined) {
            staff.roleTitle = cleanText(req.body.roleTitle, 80);
        }
        if (req.body?.active !== undefined) {
            staff.active = Boolean(req.body.active);
        }

        await staff.save();
        return res.json({
            staff: {
                id: String(staff._id),
                employeeCode: staff.employeeCode,
                fullName: staff.fullName,
                mobileNumber: staff.mobileNumber || '',
                department: staff.department,
                roleTitle: staff.roleTitle,
                active: staff.active,
            },
        });
    });

    router.get('/attendance/daily', async (req, res) => {
        const dateParam = cleanText(req.query.date ?? '', 10);
        const methodParam = cleanText(req.query.method ?? '', 16);
        const q = cleanText(req.query.q ?? '', 80).toLowerCase();

        const filter = {};
        if (/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) filter.localDate = dateParam;

        const docs = await AttendanceLog.find(filter)
            .populate('staffId', 'employeeCode fullName mobileNumber department')
            .populate('deviceId', 'deviceLabel pairingCode')
            .sort({ recordedAt: 1 })
            .limit(2000);

        const groups = new Map();
        for (const doc of docs) {
            const staff = doc.staffId && typeof doc.staffId === 'object' ? doc.staffId : null;
            const gone = !staff ? doc.deletedStaff : null;
            const staffId = staff ? String(staff._id) : gone?.id ? `deleted-${gone.id}` : 'removed';
            const key = `${doc.localDate}__${staffId}`;

            if (!groups.has(key)) {
                groups.set(key, {
                    key,
                    date: doc.localDate,
                    staffId: staff ? String(staff._id) : null,
                    employeeCode: staff?.employeeCode ?? gone?.employeeCode ?? '—',
                    staffName: staff?.fullName ?? (gone ? `${gone.fullName} (deleted)` : 'Removed staff'),
                    mobileNumber: staff?.mobileNumber || gone?.mobileNumber || '',
                    department: staff?.department ?? gone?.department ?? '—',
                    sessions: [],
                    openSession: null,
                    methods: new Set(),
                });
            }

            const row = groups.get(key);
            row.methods.add(doc.presenceMethod);

            if (doc.eventType === 'check_in') {
                if (row.openSession) {
                    row.openSession.missingOut = true;
                }
                const session = { inAt: doc.recordedAt, outAt: null, missingOut: false };
                row.sessions.push(session);
                row.openSession = session;
            } else if (doc.eventType === 'check_out') {
                if (row.openSession) {
                    row.openSession.outAt = doc.recordedAt;
                    row.openSession = null;
                } else {
                    row.sessions.push({ inAt: null, outAt: doc.recordedAt, missingOut: false });
                }
            }
        }

        let rows = [...groups.values()].map((g) => {
            if (g.openSession) {
                g.openSession.missingOut = true;
            }
            let totalMs = 0;
            for (const s of g.sessions) {
                if (s.inAt && s.outAt) {
                    const diff = new Date(s.outAt).getTime() - new Date(s.inAt).getTime();
                    if (diff > 0) totalMs += diff;
                }
            }
            return {
                key: g.key,
                date: g.date,
                staffId: g.staffId,
                employeeCode: g.employeeCode,
                staffName: g.staffName,
                mobileNumber: g.mobileNumber,
                department: g.department,
                session1: g.sessions[0] ?? null,
                session2: g.sessions[1] ?? null,
                extraSessionCount: Math.max(0, g.sessions.length - 2),
                totalMinutes: Math.round(totalMs / 60000),
                hasMissingCheckout: g.sessions.some((s) => s.missingOut),
                methods: [...g.methods],
            };
        });

        if (methodParam === 'clinic_ip' || methodParam === 'geo_radius') {
            rows = rows.filter((r) => r.methods.includes(methodParam));
        }
        if (q) {
            rows = rows.filter(
                (r) =>
                    r.staffName.toLowerCase().includes(q) ||
                    r.employeeCode.toLowerCase().includes(q) ||
                    r.mobileNumber.toLowerCase().includes(q) ||
                    r.department.toLowerCase().includes(q)
            );
        }

        rows.sort((a, b) => b.date.localeCompare(a.date) || a.staffName.localeCompare(b.staffName));
        return res.json({ rows });
    });

    router.get('/attendance', async (req, res) => {
        const dateParam = cleanText(req.query.date ?? '', 10);
        const typeParam = cleanText(req.query.type ?? '', 16);
        const methodParam = cleanText(req.query.method ?? '', 16);
        const q = cleanText(req.query.q ?? '', 80).toLowerCase();

        const filter = {};
        if (/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) filter.localDate = dateParam;
        if (typeParam === 'check_in' || typeParam === 'check_out') filter.eventType = typeParam;
        if (methodParam === 'clinic_ip' || methodParam === 'geo_radius') {
            filter.presenceMethod = methodParam;
        }

        const docs = await AttendanceLog.find(filter)
            .populate('staffId', 'employeeCode fullName mobileNumber department')
            .populate('deviceId', 'deviceLabel pairingCode')
            .sort({ recordedAt: -1 })
            .limit(250);

        const mapped = docs.map(serializeLog);
        const filtered = q
            ? mapped.filter(
                    (r) =>
                        r.staffName.toLowerCase().includes(q) ||
                        r.employeeCode.toLowerCase().includes(q) ||
                        r.mobileNumber.toLowerCase().includes(q) ||
                        r.department.toLowerCase().includes(q)
                )
            : mapped;

        return res.json({ logs: filtered });
    });

    router.get('/attendance.csv', async (req, res) => {
        const dateParam = cleanText(req.query.date ?? '', 10);
        const staffIdParam = cleanText(req.query.staffId ?? '', 32);
        const filter = {};
        if (/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) filter.localDate = dateParam;
        if (staffIdParam && isValidObjectId(staffIdParam)) filter.staffId = staffIdParam;

        const docs = await AttendanceLog.find(filter)
            .populate('staffId', 'employeeCode fullName mobileNumber department')
            .populate('deviceId', 'deviceLabel pairingCode')
            .sort({ recordedAt: -1 })
            .limit(2000);

        const header = [
            'Date',
            'Recorded at (ISO)',
            'Employee code',
            'Staff name',
            'Mobile number',
            'Department',
            'Event',
            'Presence method',
            'Client IP',
            'Distance (m)',
            'Passkey',
            'Phone label',
        ];
        const lines = [header.map(csvCell).join(',')];
        for (const row of docs.map(serializeLog)) {
            lines.push(
                [
                    row.localDate,
                    new Date(row.recordedAt).toISOString(),
                    row.employeeCode,
                    row.staffName,
                    row.mobileNumber,
                    row.department,
                    row.eventType,
                    row.presenceMethod,
                    row.clientIp,
                    row.distanceMeters ?? '',
                    row.passkeyUsed ? 'yes' : 'no',
                    row.deviceLabel,
                ]
                    .map(csvCell)
                    .join(',')
            );
        }

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
            'Content-Disposition',
            `attachment; filename="newvenus-attendance${dateParam ? `-${dateParam}` : ''}.csv"`
        );
        res.setHeader('Cache-Control', 'no-store');
        return res.send(lines.join('\n') + '\n');
    });

    router.get('/qr', async (req, res) => {
        const sizeParam = Number.parseInt(String(req.query.size ?? '280'), 10);
        const size = Number.isFinite(sizeParam) ? Math.min(Math.max(sizeParam, 160), 420) : 280;
        const tokenDoc = await getOrCreateActiveKioskToken(config, req.user._id);
        return res.json({ kiosk: await serializeKiosk(req, tokenDoc, config, size) });
    });

    router.post('/qr/rotate', async (req, res) => {
        const sizeParam = Number.parseInt(String(req.query.size ?? '280'), 10);
        const size = Number.isFinite(sizeParam) ? Math.min(Math.max(sizeParam, 160), 420) : 280;
        const tokenDoc = await rotateKioskToken(config, req.user._id);
        return res.json({ kiosk: await serializeKiosk(req, tokenDoc, config, size) });
    });

    router.get('/settings/presence', async (req, res) => {
        const settings = await getOrCreateClinicSettings(config);
        return res.json({ settings: serializePresenceSettings(settings) });
    });

    router.put('/settings/presence', async (req, res) => {
        const settings = await getOrCreateClinicSettings(config);
        const clinicName = cleanText(req.body?.clinicName, 80);
        const rawLat = req.body?.latitude;
        const rawLng = req.body?.longitude;
        if (rawLat === '' || rawLat === null || rawLat === undefined || rawLng === '' || rawLng === null || rawLng === undefined) {
            return res.status(400).json({ error: 'Enter both clinic latitude and longitude.' });
        }
        const latitude = Number(rawLat);
        const longitude = Number(rawLng);
        const radiusMeters = Number(req.body?.radiusMeters);

        if (!clinicName || clinicName.length < 2) {
            return res.status(400).json({ error: 'Enter a clinic name.' });
        }
        if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
            return res.status(400).json({ error: 'Latitude must be between -90 and 90.' });
        }
        if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
            return res.status(400).json({ error: 'Longitude must be between -180 and 180.' });
        }
        if (!Number.isFinite(radiusMeters) || radiusMeters < 10 || radiusMeters > 50000) {
            return res.status(400).json({ error: 'Radius must be between 10 and 50,000 meters.' });
        }

        settings.clinicName = clinicName;
        settings.latitude = latitude;
        settings.longitude = longitude;
        settings.radiusMeters = Math.round(radiusMeters);
        settings.updatedBy = req.user._id;
        await settings.save();

        return res.json({ settings: serializePresenceSettings(settings) });
    });

    return router;
}

module.exports = { createAdminRouter };
