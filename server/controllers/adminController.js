const asyncHandler = require('express-async-handler');
const User = require('../models/User');
const Appointment = require('../models/Appointment');
const Invoice = require('../models/Invoice');
const AuditLog = require('../models/AuditLog');
const io = require('../socket');
const { generateRandomPassword, sendWelcomeEmail } = require('../utils/otpHelper');
const { logAction } = require('../utils/logger');

// @desc    Get all users (Admins only)
// @route   GET /api/admin/users
// @access  Private/Admin
const getUsers = asyncHandler(async (req, res) => {
    let filter = {};
    if (req.user.role === 'admin') {
        filter = { role: { $in: ['patient', 'doctor', 'pharmacy'] } };
    }
    const users = await User.find(filter).select('-password');
    res.json(users);
});

// @desc    Get all hospital invoices
// @route   GET /api/admin/invoices
// @access  Private/Admin
const getInvoices = asyncHandler(async (req, res) => {
    const invoices = await Invoice.find({})
        .populate('patient', 'name')
        .populate('appointment', 'date status')
        .sort({ createdAt: -1 });
    res.json(invoices);
});

// @desc    Get all audit logs
// @route   GET /api/admin/logs
// @access  Private/Admin
const getAuditLogs = asyncHandler(async (req, res) => {
    const logs = await AuditLog.find({})
        .populate('user', 'name role')
        .sort({ createdAt: -1 });
    res.json(logs);
});

// @desc    Manage Doctors (Create/Update/Delete)
// @route   POST /api/admin/doctors
// @access  Private/Admin
const createDoctor = asyncHandler(async (req, res) => {
    const { name, email, phone, specialization, age, gender, doctorDetails } = req.body;

    if (!email) {
        res.status(400);
        throw new Error('Email is required for doctors');
    }

    if (!age || !gender) {
        res.status(400);
        throw new Error('Age and Gender are required fields');
    }

    const userExists = await User.findOne({
        $or: [
            { email: email },
            { phone: phone }
        ]
    });

    if (userExists) {
        res.status(400);
        if (userExists.email === email && userExists.phone === phone) {
            throw new Error('User with this email and phone number already exists');
        }
        if (userExists.email === email) {
            throw new Error('User with this email already exists');
        }
        if (userExists.phone === phone) {
            throw new Error('User with this phone number already exists');
        }
        throw new Error('User already exists');
    }

    const password = generateRandomPassword(name);

    const doctor = await User.create({
        name,
        email,
        phone,
        specialization,
        age,
        gender,
        password,
        role: 'doctor',
        profileCreated: true,
        doctorDetails
    });

    await sendWelcomeEmail(email, name, password, 'doctor');

    await logAction({
        user: req.user,
        action: 'Create Doctor',
        resource: 'User Management',
        details: `Created doctor profile for ${name} (${email}) - ${specialization || 'General'}`,
        req
    });

    res.status(201).json(doctor);
});

// @desc    Delete user
// @route   DELETE /api/admin/users/:id
// @access  Private/Admin
const deleteUser = asyncHandler(async (req, res) => {
    const user = await User.findById(req.params.id);
    if (!user) {
        res.status(404);
        throw new Error('User not found');
    }
    if (user.role === 'superadmin') {
        res.status(403);
        throw new Error('Superadmin accounts cannot be deleted');
    }

    // Soft Delete
    user.isDeleted = true;
    await user.save();

    await logAction({
        user: req.user,
        action: 'Delete User',
        resource: 'User Management',
        details: `Soft deleted user ${user.name} (${user.email}) - Data preserved`,
        req
    });

    res.json({ message: 'User removed from active registry' });
});

// @desc    Update user details
// @route   PUT /api/admin/users/:id
// @access  Private/Admin
const updateUser = asyncHandler(async (req, res) => {
    const user = await User.findById(req.params.id);
    if (!user) {
        res.status(404);
        throw new Error('User not found');
    }

    const { name, email, phone, age, gender, occupation, specialization, doctorDetails } = req.body;
    
    // Check if email or phone is taken by another user
    if (email && email !== user.email) {
        const emailExists = await User.findOne({ email });
        if (emailExists) {
            res.status(400);
            throw new Error('Email already taken');
        }
    }
    
    if (phone && phone !== user.phone) {
        const phoneExists = await User.findOne({ phone });
        if (phoneExists) {
            res.status(400);
            throw new Error('Phone number already taken');
        }
    }

    user.name = name || user.name;
    user.email = email || user.email;
    user.phone = phone || user.phone;
    user.age = age || user.age;
    user.gender = gender || user.gender;
    
    if (user.role === 'patient') {
        user.occupation = occupation || user.occupation;
    } else if (user.role === 'doctor') {
        user.specialization = specialization || user.specialization;
        if (doctorDetails) {
            user.doctorDetails = {
                qualification: doctorDetails.qualification || user.doctorDetails?.qualification,
                nameTamil: doctorDetails.nameTamil || user.doctorDetails?.nameTamil,
                additionalQualifications: doctorDetails.additionalQualifications || user.doctorDetails?.additionalQualifications,
                roleTitle: doctorDetails.roleTitle || user.doctorDetails?.roleTitle,
                regdNo: doctorDetails.regdNo || user.doctorDetails?.regdNo
            };
        }
    }

    const updatedUser = await user.save();

    await logAction({
        user: req.user,
        action: 'Update User',
        resource: 'User Management',
        details: `Updated details for ${updatedUser.name} (${updatedUser.email || updatedUser.phone})`,
        req
    });

    res.json(updatedUser);
});

// @desc    Restore a soft-deleted user
// @route   PUT /api/admin/users/:id/restore
// @access  Private/Admin
const restoreUser = asyncHandler(async (req, res) => {
    const user = await User.findById(req.params.id);
    if (!user) {
        res.status(404);
        throw new Error('User not found');
    }

    // Restore User
    user.isDeleted = false;
    await user.save();

    await logAction({
        user: req.user,
        action: 'Restore User',
        resource: 'User Management',
        details: `Restored user ${user.name} (${user.email}) from archives`,
        req
    });

    res.json({ message: 'User restored successfully' });
});

// @desc    Assign appointment to a doctor
// @route   POST /api/admin/appointments
// @access  Private/Admin
const assignAppointment = asyncHandler(async (req, res) => {
    const { patientId, doctorId, date, type, reason, vitals } = req.body;

    const appointment = await Appointment.create({
        patient: patientId,
        doctor: doctorId,
        date,
        type,
        reason,
        vitals,
        status: 'Accepted' // Assigned by admin, so pre-accepted
    });

    await logAction({
        user: req.user,
        action: 'Assign Appointment',
        resource: 'Appointment Management',
        details: `Assigned new appointment to doctor ID ${doctorId} for patient ID ${patientId}`,
        req
    });


    // Notify the doctor via WebSocket
    io.getIO().emit('notification', {
        action: 'ASSIGN_APPOINTMENT',
        doctorId: doctorId.toString(),
        message: `New appointment assigned for ${date} (${reason})`,
        data: appointment
    });

    res.status(201).json(appointment);
});

// @desc    Find existing patients by phone number
// @route   GET /api/admin/patients/lookup?phone=
// @access  Private/Admin
const lookupPatientsByPhone = asyncHandler(async (req, res) => {
    const digits = String(req.query.phone || '').replace(/\D/g, '');
    if (digits.length < 10) {
        res.status(400);
        throw new Error('Enter a valid phone number');
    }
    const last10 = digits.slice(-10);
    const patients = await User.find({
        role: 'patient',
        phone: { $regex: last10.split('').join('\\D*') + '\\D*$' }
    }).select('-password');
    res.json(patients);
});

// @desc    Onboard a new patient
// @route   POST /api/admin/patients
// @access  Private/Admin
const createPatient = asyncHandler(async (req, res) => {
    const { name, email, phone, age, gender, occupation } = req.body;

    if (!age || !gender) {
        res.status(400);
        throw new Error('Age and Gender are required fields');
    }

    if (email) {
        const userExists = await User.findOne({ email });
        if (userExists) {
            res.status(400);
            throw new Error('User with this email already exists');
        }
    }

    const password = generateRandomPassword(name);

    const patient = await User.create({
        name,
        email: email || undefined,
        phone,
        age,
        gender,
        occupation: occupation || undefined,
        password,
        role: 'patient',
        profileCreated: true
    });

    // For patients, we don't send emails as the portal is disabled
    if (patient.role === 'doctor') {
        await sendWelcomeEmail(email, name, password, 'doctor');
    }

    await logAction({
        user: req.user,
        action: 'Create Patient',
        resource: 'User Management',
        details: `Registered new patient ${name} ${email ? `(${email})` : ''} through portal manager`,
        req
    });

    res.status(201).json(patient);
});

// @desc    Get all appointments
// @route   GET /api/admin/appointments
// @access  Private/Admin
const getAppointments = asyncHandler(async (req, res) => {
    const appointments = await Appointment.find({})
        .populate('patient', 'name email')
        .populate('doctor', 'name email doctorDetails')
        .sort({ createdAt: -1 });
    res.json(appointments);
});

// @desc    Delete/Cancel appointment
// @route   DELETE /api/admin/appointments/:id
// @access  Private/Admin
const deleteAppointment = asyncHandler(async (req, res) => {
    const appointment = await Appointment.findById(req.params.id);
    if (!appointment) {
        res.status(404);
        throw new Error('Appointment not found');
    }
    if (appointment.status === 'Completed') {
        res.status(403);
        throw new Error('Completed appointments cannot be removed');
    }
    await appointment.deleteOne();

    await logAction({
        user: req.user,
        action: 'Cancel Appointment',
        resource: 'Appointment Management',
        details: `Cancelled appointment ID ${req.params.id}`,
        req
    });

    res.json({ message: 'Appointment removed' });
});

// @desc    Update appointment date
// @route   PUT /api/admin/appointments/:id/date
// @access  Private/Admin
const updateAppointmentDate = asyncHandler(async (req, res) => {
    const { date } = req.body;
    const appointment = await Appointment.findById(req.params.id);

    if (!appointment) {
        res.status(404);
        throw new Error('Appointment not found');
    }

    if (!date) {
        res.status(400);
        throw new Error('Date is required');
    }

    appointment.date = date;
    const updatedAppointment = await appointment.save();

    await logAction({
        user: req.user,
        action: 'Update Appointment Date',
        resource: 'Appointment Management',
        details: `Updated date of appointment ID ${req.params.id} to ${date}`,
        req
    });

    // Notify the doctor
    if (appointment.doctor) {
        io.getIO().emit('notification', {
            action: 'UPDATE_APPOINTMENT',
            doctorId: appointment.doctor.toString(),
            message: `Appointment date updated to ${date}`,
            data: updatedAppointment
        });
    }

    res.json(updatedAppointment);
});

// @desc    Update invoice status
// @route   PATCH /api/admin/invoices/:id/status
// @access  Private/Admin
const updateInvoiceStatus = asyncHandler(async (req, res) => {
    const { status } = req.body;
    const invoice = await Invoice.findById(req.params.id);

    if (!invoice) {
        res.status(404);
        throw new Error('Invoice not found');
    }

    invoice.status = status;
    const updatedInvoice = await invoice.save();

    await logAction({
        user: req.user,
        action: 'Update Invoice',
        resource: 'Financial Hub',
        details: `Updated status of invoice ${invoice.invoiceNumber} to ${status}`,
        req
    });

    res.json(updatedInvoice);
});

// @desc    Migrate User IDs
// @route   POST /api/admin/migrate-ids
// @access  Private/Admin
const migrateUserIds = asyncHandler(async (req, res) => {
    // Find all users without displayId
    const users = await User.find({ displayId: { $exists: false } });

    let updatedCount = 0;
    for (const user of users) {
        // Saving triggers the pre-save hook which generates displayId
        await user.save();
        updatedCount++;
    }

    res.json({ message: `Successfully migrated ${updatedCount} users`, count: updatedCount });
});

// @desc    Get user by ID
// @route   GET /api/admin/users/:id
// @access  Private/Admin
const getUserById = asyncHandler(async (req, res) => {
    const user = await User.findById(req.params.id).select('-password');
    if (!user) {
        res.status(404);
        throw new Error('User not found');
    }
    res.json(user);
});

// @desc    Toggle lock status of user
// @route   PUT /api/admin/users/:id/lock
// @access  Private/Admin
const toggleUserLock = asyncHandler(async (req, res) => {
    const user = await User.findById(req.params.id);
    if (!user) {
        res.status(404);
        throw new Error('User not found');
    }
    if (user.role === 'superadmin') {
        res.status(403);
        throw new Error('Superadmin accounts cannot be locked');
    }

    user.isLocked = !user.isLocked;
    await user.save();

    await logAction({
        user: req.user,
        action: user.isLocked ? 'Lock User' : 'Unlock User',
        resource: 'User Management',
        details: `${user.isLocked ? 'Locked' : 'Unlocked'} user ${user.name} (${user.email})`,
        req
    });

    res.json(user);
});

// @desc    Create Pharmacy User
// @route   POST /api/admin/pharmacy
// @access  Private/Superadmin
const createPharmacyUser = asyncHandler(async (req, res) => {
    const { name, email, phone, password } = req.body;

    if (!name || !email || !phone) {
        res.status(400);
        throw new Error('Name, email, and phone are required');
    }

    const userExists = await User.findOne({
        $or: [{ email }, { phone }]
    });

    if (userExists) {
        res.status(400);
        if (userExists.email === email) throw new Error('User with this email already exists');
        if (userExists.phone === phone) throw new Error('User with this phone number already exists');
        throw new Error('User already exists');
    }

    const userPassword = password || generateRandomPassword(name);

    const pharmacyUser = await User.create({
        name,
        email,
        phone,
        password: userPassword,
        role: 'pharmacy',
        profileCreated: true
    });

    try {
        await sendWelcomeEmail(email, name, userPassword, 'pharmacy');
    } catch (err) {
        console.warn('Welcome email skipped:', err.message);
    }

    await logAction({
        user: req.user,
        action: 'Create Pharmacy User',
        resource: 'User Management',
        details: `Created pharmacy staff profile for ${name} (${email})`,
        req
    });

    res.status(201).json(pharmacyUser);
});

module.exports = {
    getUsers,
    getUserById,
    createDoctor,
    createPatient,
    lookupPatientsByPhone,
    createPharmacyUser,
    deleteUser,
    toggleUserLock,
    updateUser,
    restoreUser,
    getInvoices,
    getAuditLogs,
    assignAppointment,
    getAppointments,
    updateAppointmentDate,
    deleteAppointment,
    updateInvoiceStatus,
    migrateUserIds
};

