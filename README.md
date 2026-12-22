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
- **Presence check:** clinic Wi-Fi IP list first, otherwise GPS within the radius. Set the clinic latitude/longitude in the tab before use.

Code: `server/attendance/` (mounted at `/api/attendance`), `client/src/pages/admin/attendance/`, `client/src/pages/attendance/StaffScan.jsx`, `client/src/services/attendanceApi.js`.
Data: separate `attendance_*` MongoDB collections (`attendance_staff`, `attendance_devices`, `attendance_logs`, `attendance_kiosk_tokens`, `attendance_settings`).
Settings: `ATTENDANCE_*` keys in `server/.env.example`. Set `ATTENDANCE_SCAN_BASE_URL` (or `FRONTEND_URL`) to the client address so the QR opens the right `/scan` page.
