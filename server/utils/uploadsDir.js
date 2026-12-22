// Folder for uploaded report files.
// UPLOADS_DIR wins; on Vercel the project folder is read-only, so use /tmp (files there are temporary).
const path = require('path');

module.exports = process.env.UPLOADS_DIR
    || (process.env.VERCEL ? path.join('/tmp', 'uploads') : path.join(__dirname, '..', 'uploads'));
