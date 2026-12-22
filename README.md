# New Venus Clinic CRM (monorepo)

One repo for the New Venus Clinic portal.

```
newvenus-monorepo/
├── client/   React 19 + Vite + Tailwind (was newVenus-frontend)
├── server/   Express 5 + MongoDB/Mongoose + Socket.IO (was newVenus-backend)
└── package.json   root scripts
```

## Setup

1. Node 20+ and npm.
2. Env files: copy the examples and fill in the values.
   ```
   cp client/.env.example client/.env
   cp server/.env.example server/.env
   ```
   For local work, point `VITE_API_URL` in `client/.env` at the local server, for example `http://localhost:5003/api` (the server's default `PORT` is 5003).
3. Install everything (root, client and server) in one go:
   ```
   npm install
   ```

## Commands (run from the root)

| Command | What it does |
| --- | --- |
| `npm run dev` | client (Vite, port 5173) and server (nodemon) together |
| `npm run dev:client` | client only |
| `npm run dev:server` | server only |
| `npm run build` | production build of the client into `client/dist` |
| `npm start` | server in production mode (`node index.js`) |
| `npm run lint` | ESLint on the client |

Each app keeps its own `package.json` and `package-lock.json`, so `client/` can still be deployed on its own (Vercel, `client/vercel.json`) and `server/` on its own (Hostinger / Node host).

## Staff Attendance (QR check-in)

Added as one new tab. Nothing else in the CRM changed behaviour.

- **Admin tab:** sidebar > Staff > Staff Attendance (`/admin/attendance`), for `superadmin` and `admin`. Uses the normal CRM login.
  Overview, phone approvals, daily summary and all scans (CSV export), staff list, live QR, clinic presence settings.
- **Kiosk screen:** `/admin/attendance/kiosk`. Open it on the reception tablet after logging in as admin. The QR changes every 10 s (5 s grace).
- **Staff page:** `/scan` (public). Staff scan the kiosk QR with the phone camera. First scan: register the phone (employee code, name, 10-digit mobile), admin approves it. Later scans check in, then check out (2-minute double-scan guard).
- **Presence check:** GPS only: the phone must be within the clinic radius. Set the clinic latitude/longitude in the tab before use.

Code: `server/attendance/` (mounted at `/api/attendance`), `client/src/pages/admin/attendance/`, `client/src/pages/attendance/StaffScan.jsx`, `client/src/services/attendanceApi.js`.
Data: separate `attendance_*` MongoDB collections (`attendance_staff`, `attendance_devices`, `attendance_logs`, `attendance_kiosk_tokens`, `attendance_settings`).
Settings: `ATTENDANCE_*` keys in `server/.env.example`. Set `ATTENDANCE_SCAN_BASE_URL` (or `FRONTEND_URL`) to the client address so the QR opens the right `/scan` page.

## Deploy on Vercel (separate from the live clinic site)

This copy runs on its own Vercel project and its own MongoDB. It never uses the live newvenusclinic.online database.

`vercel.json` at the root sets up two Vercel Services in one project: `client` (Vite, all pages) and `server` (Express, `/api/*`). The browser calls `/api` on the same address.

**Environment variables (Vercel > Settings > Environment Variables, Production):**

| Key | Value |
| --- | --- |
| `MONGODB_URI` | The NEW Atlas database, e.g. `mongodb+srv://<user>:<password>@<cluster>/newvenus_attendance?retryWrites=true&w=majority` |
| `JWT_SECRET` | New random string (not the live site's) |
| `NODE_ENV` | `production` |
| `ATTENDANCE_QR_SECRET` | New random string |
| `ATTENDANCE_SCAN_BASE_URL` | `https://<your-project>.vercel.app` |
| `FRONTEND_URL` | `https://<your-project>.vercel.app` |
| `BACKEND_URL` | `https://<your-project>.vercel.app` |
| `SEED_DEFAULT_PHARMACY` | `false` (skips the built-in pharmacy login whose password is fixed in code) |
| `VITE_API_URL` | `/api` |
| `VITE_SOCKET_URL` | `off` |
| `EMAIL_SERVICE`, `EMAIL_USER`, `EMAIL_PASS` | Only if OTP / forgot-password mails are needed |

Random strings: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

Atlas: Network Access must allow `0.0.0.0/0` (Vercel has no fixed IP).

**First admin login** (run on your Mac, against the NEW database):

```
cd server
MONGODB_URI='<new atlas uri>' SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD='<long password>' \
SEED_ADMIN_NAME='Your Name' SEED_ADMIN_PHONE=9xxxxxxxxx npm run seed:admin
```

It prints the database host first. Run it again with `-- --yes` at the end to create the user.

**What doesn't work on Vercel serverless:**
- Live notifications (Socket.IO): turned off with `VITE_SOCKET_URL=off`; emits on the server do nothing.
- Uploaded report files: saved to `/tmp`, lost after the request. Needs cloud storage (S3, Cloudinary, Vercel Blob) to keep them.
- Prescription images read from `server/uploads`: not available.
- The attendance "too many phone requests" limit is per function instance, not global.
Nothing else uses timers or cron.

## One phone per staff + passkey check-in

- **One active phone per staff.** Approving a new phone for a staff member revokes their old phone ("Replaced by new phone NV-XXXX"). The approvals list warns "Replaces active phone …" and the button reads "Approve & replace". Lost phone: staff registers the new phone with the same employee code, shows it at reception, admin matches the pairing code and approves. Attendance history stays with the staff, not the phone.
- **Passkey (fingerprint / face / screen lock).** After approval the staff page asks to "Set up fingerprint / face lock" once. Every check-in then needs: live QR (checked at the start), the passkey signature from that same phone, and the GPS check. A second phone or an incognito tab has no passkey, so it can't check in for someone else.
- **Default `ATTENDANCE_PASSKEY_MODE=required`.** A phone without a passkey can't check in. If the phone has no fingerprint/face/screen lock, the staff taps "Ask admin to allow this phone"; the admin sees "Asks: no fingerprint" and can press "Allow without passkey" for that phone only. Admin can also "Reset passkey" (staff sets it up again).
- Passkeys belong to one domain (`ATTENDANCE_RP_ID`, default = host of `ATTENDANCE_SCAN_BASE_URL`). Moving to a new domain later means staff set up passkeys again.
- Tests: `cd server && npm run test:attendance` (uses a software authenticator; no database needed).

### Deleting staff
Staff drawer > "Delete permanently" (superadmin only). Type the employee code to confirm. It removes the staff record, their phones and passkey, and writes a line in Audit Logs. Attendance history is kept: each record keeps a copy of the name and employee code and shows as "Name (deleted)" in reports and CSV. The same employee code can be added again later.
