// Attendance models. Each uses its own "attendance_*" collection, so CRM data is never touched.
const mongoose = require('mongoose');

const { Schema } = mongoose;

const staffSchema = new Schema(
    {
        employeeCode: { type: String, required: true, unique: true, uppercase: true, trim: true },
        fullName: { type: String, required: true, trim: true },
        mobileNumber: { type: String, default: '', trim: true },
        department: { type: String, required: true, trim: true, default: 'General' },
        roleTitle: { type: String, default: '', trim: true },
        active: { type: Boolean, default: true, index: true },
    },
    { timestamps: true, collection: 'attendance_staff' }
);

const deviceSchema = new Schema(
    {
        tokenHash: { type: String, required: true, unique: true },
        pairingCode: { type: String, required: true, unique: true, uppercase: true },
        staffId: { type: Schema.Types.ObjectId, ref: 'AttendanceStaff', default: null, index: true },
        requestedCode: { type: String, required: true, uppercase: true, trim: true },
        requestedName: { type: String, required: true, trim: true },
        requestedMobile: { type: String, default: '', trim: true },
        requestedDepartment: { type: String, default: 'General', trim: true },
        deviceLabel: { type: String, required: true, trim: true },
        status: { type: String, enum: ['pending', 'approved', 'revoked'], default: 'pending', index: true },
        reviewNote: { type: String, default: null },
        reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
        reviewedAt: { type: Date, default: null },
        lastSeenAt: { type: Date, default: Date.now },
        // Passkey state for this phone.
        passkeyExempt: { type: Boolean, default: false },
        passkeyExemptBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
        passkeyExemptAt: { type: Date, default: null },
        passkeyHelpRequestedAt: { type: Date, default: null },
        // One pending WebAuthn challenge at a time (kept in the DB so it works on serverless).
        webauthnChallenge: { type: String, default: null },
        webauthnChallengeType: { type: String, enum: ['register', 'checkin', null], default: null },
        webauthnChallengeExpiresAt: { type: Date, default: null },
        webauthnQrTokenId: { type: Schema.Types.ObjectId, ref: 'AttendanceKioskToken', default: null },
    },
    { timestamps: true, collection: 'attendance_devices' }
);

const kioskTokenSchema = new Schema(
    {
        token: { type: String, required: true, unique: true },
        slot: { type: Number, required: true },
        windowStart: { type: Date, required: true },
        rotatesAt: { type: Date, required: true },
        expiresAt: { type: Date, required: true, index: true },
        createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
        active: { type: Boolean, default: true, index: true },
    },
    { timestamps: true, collection: 'attendance_kiosk_tokens' }
);
kioskTokenSchema.index({ slot: 1 }, { unique: true, partialFilterExpression: { active: true } });

const settingsSchema = new Schema(
    {
        key: { type: String, required: true, unique: true, default: 'default' },
        clinicName: { type: String, required: true, trim: true, default: 'New Venus Clinic' },
        latitude: { type: Number, min: -90, max: 90, default: null },
        longitude: { type: Number, min: -180, max: 180, default: null },
        radiusMeters: { type: Number, required: true, min: 10, max: 50000, default: 100 },
        updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    },
    { timestamps: true, collection: 'attendance_settings' }
);

const logSchema = new Schema(
    {
        staffId: { type: Schema.Types.ObjectId, ref: 'AttendanceStaff', required: true, index: true },
        deviceId: { type: Schema.Types.ObjectId, ref: 'AttendanceDevice', default: null },
        qrTokenId: { type: Schema.Types.ObjectId, ref: 'AttendanceKioskToken', default: null },
        eventType: { type: String, enum: ['check_in', 'check_out'], required: true, index: true },
        // GPS only now ('geo_radius'); 'clinic_ip' stays valid for any older records.
        presenceMethod: { type: String, enum: ['clinic_ip', 'geo_radius'], required: true, index: true },
        clientIp: { type: String, default: '' },
        distanceMeters: { type: Number, default: null },
        accuracyMeters: { type: Number, default: null },
        latitude: { type: Number, default: null },
        longitude: { type: Number, default: null },
        passkeyUsed: { type: Boolean, default: false },
        // Filled in when the staff member is deleted, so their history still shows who it was.
        deletedStaff: {
            type: new Schema({
                id: String,
                employeeCode: String,
                fullName: String,
                department: String,
                mobileNumber: String,
                deletedAt: Date,
            }, { _id: false }),
            default: null,
        },
        recordedAt: { type: Date, required: true, default: Date.now, index: true },
        localDate: { type: String, required: true, index: true },
    },
    { timestamps: true, collection: 'attendance_logs' }
);
logSchema.index({ staffId: 1, localDate: 1 });

// A passkey (WebAuthn credential) set up on one approved phone. One per phone.
const passkeySchema = new Schema(
    {
        deviceId: { type: Schema.Types.ObjectId, ref: 'AttendanceDevice', required: true, index: true },
        staffId: { type: Schema.Types.ObjectId, ref: 'AttendanceStaff', required: true, index: true },
        credentialId: { type: String, required: true, unique: true }, // base64url
        publicKey: { type: String, required: true }, // base64url COSE key
        counter: { type: Number, default: 0 },
        transports: { type: [String], default: [] },
        deviceType: { type: String, default: '' },
        backedUp: { type: Boolean, default: false },
        lastUsedAt: { type: Date, default: null },
    },
    { timestamps: true, collection: 'attendance_passkeys' }
);

const model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);

module.exports = {
    Staff: model('AttendanceStaff', staffSchema),
    Device: model('AttendanceDevice', deviceSchema),
    KioskToken: model('AttendanceKioskToken', kioskTokenSchema),
    ClinicSettings: model('AttendanceSettings', settingsSchema),
    AttendanceLog: model('AttendanceLog', logSchema),
    Passkey: model('AttendancePasskey', passkeySchema),
};
