// Creates the first superadmin login in the database at MONGODB_URI.
//
//   SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD='long-password' \
//   SEED_ADMIN_NAME='Mohan' SEED_ADMIN_PHONE=9xxxxxxxxx npm run seed:admin -- --yes
//
// MONGODB_URI comes from the environment or server/.env. Point it at the NEW database only.
// It never changes an existing user: if the email is already there, it stops.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const User = require('../models/User');

async function main() {
    const uri = process.env.MONGODB_URI;
    const email = String(process.env.SEED_ADMIN_EMAIL || '').trim().toLowerCase();
    const password = String(process.env.SEED_ADMIN_PASSWORD || '');
    const name = String(process.env.SEED_ADMIN_NAME || 'Administrator').trim();
    const phone = String(process.env.SEED_ADMIN_PHONE || '').replace(/\D/g, '');

    if (!uri) throw new Error('Set MONGODB_URI (the new database).');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Set SEED_ADMIN_EMAIL to a valid email.');
    if (password.length < 10) throw new Error('Set SEED_ADMIN_PASSWORD (at least 10 characters).');
    if (!/^\d{10}$/.test(phone)) throw new Error('Set SEED_ADMIN_PHONE to a 10-digit mobile number.');

    // Show which database this will write to (no password), and require --yes.
    let target = 'unknown';
    try {
        const u = new URL(uri);
        target = `${u.host}${u.pathname || ''}`;
    } catch { /* keep unknown */ }
    console.log(`Database: ${target}`);
    if (!process.argv.includes('--yes')) {
        console.log('Check that this is the NEW database, then run again with --yes.');
        return;
    }

    await mongoose.connect(uri);
    if (await User.exists({ email })) {
        console.log(`A user with ${email} already exists. Nothing changed.`);
        return;
    }
    const user = new User({ name, email, phone, password, role: 'superadmin', profileCreated: true });
    await user.save();
    console.log(`Superadmin created: ${email} (${user.displayId}). Log in with this email and the password you set.`);
}

main()
    .catch((err) => {
        console.error(`seed:admin failed: ${err.message}`);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
