const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const dotenv = require('dotenv');
const mongoose = require('mongoose');
const path = require('path');
const fs = require('fs');

// Load environment variables
dotenv.config();

const app = express();

// Middleware
app.use(helmet({
    crossOriginResourcePolicy: false,
    crossOriginEmbedderPolicy: false,
}));

const allowedOrigins = [
    'http://localhost:5173',
    'https://new-venus-clinic.vercel.app',
    'https://newvenusclinic.online',
    'https://www.newvenusclinic.online',
    'https://new-venus-clinic-git-main-tndevelopers2024s-projects.vercel.app' // Extra vercel preview just in case
];

// Conflict-Avoiding CORS Middleware
app.use((req, res, next) => {
    const rawOrigin = req.headers.origin;
    
    // Handle cases where the proxy might duplicate the Origin header
    // e.g. "https://domain.com, https://domain.com"
    const origin = rawOrigin ? rawOrigin.split(',')[0].trim() : null;

    const isAllowed = !origin || 
                      allowedOrigins.includes(origin) || 
                      origin.endsWith('.vercel.app') || 
                      origin.includes('vercel.app') ||
                      origin.includes('localhost') ||
                      /^http:\/\/192\.168\.\d{1,3}\.\d{1,3}(:\d+)?$/.test(origin) || // local network dev (phone testing)
                      origin.endsWith('newvenusclinic.online');

    if (isAllowed && origin) {
        // Only set header if NOT already set by Proxy (OpenLiteSpeed/Nginx)
        if (!res.getHeader('Access-Control-Allow-Origin')) {
            res.setHeader('Access-Control-Allow-Origin', origin);
            res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS');
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, Accept, x-doctor-id');
            res.setHeader('Access-Control-Allow-Credentials', 'true');
        }
    }
    
    // Handle Preflight
    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }
    next();
});

// app.options() is no longer needed as app.use(cors()) handles OPTIONS automatically
app.use(morgan('dev'));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Ensure uploads directory exists.
// On Vercel the code folder is read-only, so uploads go to /tmp (temporary, not kept between requests).
const uploadsDir = require('./utils/uploadsDir');
try {
    if (!fs.existsSync(uploadsDir)) {
        fs.mkdirSync(uploadsDir, { recursive: true });
    }
} catch (err) {
    console.error('Could not create uploads folder:', err.message);
}

// Serve static files
app.use('/uploads', express.static(uploadsDir));

// Database connection.
// One cached connection per process, so Vercel serverless calls reuse it instead of reconnecting.
const isVercel = Boolean(process.env.VERCEL);
let dbPromise = null;
const connectDB = () => {
    if (dbPromise) return dbPromise;
    dbPromise = (async () => {
        console.log('Connecting to:', process.env.MONGODB_URI ? process.env.MONGODB_URI.replace(/:([^@]+)@/, ':****@') : 'undefined');
        await mongoose.connect(process.env.MONGODB_URI);
        console.log('MongoDB Connected...');
        if (process.env.SEED_DEFAULT_PHARMACY !== 'false') {
            const seedPharmacyUser = require('./utils/seedPharmacy');
            await seedPharmacyUser();
        }
        const syncDoctorDrugs = require('./utils/syncDoctorDrugs');
        await syncDoctorDrugs();
    })().catch((err) => {
        console.error('Database connection failed:', err.message);
        dbPromise = null;
        if (!isVercel) process.exit(1);
        throw err;
    });
    return dbPromise;
};

connectDB().catch(() => {});

// Wait for the database before handling API calls (matters on a cold serverless start).
app.use('/api', (req, res, next) => {
    connectDB().then(() => next()).catch(() => {
        res.status(503).json({ message: 'Database not reachable. Try again in a moment.' });
    });
});

// Basic Route
app.get('/', (req, res) => {
    res.json({ message: 'Welcome to New Venus Clinic Portal API' });
});

// Routes
app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/doctor', require('./routes/doctorRoutes'));
app.use('/api/patient', require('./routes/patientRoutes'));
app.use('/api/admin', require('./routes/adminRoutes'));
app.use('/api/pharmacy', require('./routes/pharmacyRoutes'));
app.use('/api/attendance', require('./attendance')); // Staff QR attendance (own attendance_* collections)

// Error Handling Middleware
const { notFound, errorHandler } = require('./middleware/errorMiddleware');
app.use(notFound);
app.use(errorHandler);

// On Vercel the app is exported and run as a serverless function (no listen, no Socket.IO).
// Locally / on a normal Node host it listens and starts Socket.IO as before.
if (!isVercel) {
    const PORT = process.env.PORT || 5003;
    const server = app.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
    });

    const io = require('./socket').init(server);
    io.on('connection', socket => {
        console.log('Client connected');
    });
}

module.exports = app;
