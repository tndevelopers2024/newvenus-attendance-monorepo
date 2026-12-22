// Staff attendance API. Admin calls reuse the CRM's axios client (JWT from the CRM login).
// Staff /scan calls use a plain client with no CRM token: each phone keeps its own device token.
import axios from 'axios';
import api from './api';

const baseURL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
const scanClient = axios.create({ baseURL });

const DEVICE_TOKEN_KEY = 'nv_attendance_device';

export const deviceTokenStore = {
    get: () => {
        try { return localStorage.getItem(DEVICE_TOKEN_KEY) || ''; } catch { return ''; }
    },
    set: (token) => {
        try { localStorage.setItem(DEVICE_TOKEN_KEY, token); } catch { /* private mode */ }
    },
};

// Turns an axios error into { message, code, status, data } for the UI.
export function attendanceError(err) {
    const data = err?.response?.data || {};
    return {
        message: data.error || data.message || err?.message || 'Request failed.',
        code: data.code,
        status: err?.response?.status,
        data,
    };
}

export const attendanceAdminApi = {
    overview: () => api.get('/attendance/admin/overview'),
    devices: (status = 'all') => api.get('/attendance/admin/devices', { params: { status } }),
    deviceAction: (id, action, reviewNote) => api.post(`/attendance/admin/devices/${id}/${action}`, reviewNote ? { reviewNote } : {}),
    staff: (q = '') => api.get('/attendance/admin/staff', { params: q ? { q } : {} }),
    addStaff: (data) => api.post('/attendance/admin/staff', data),
    staffDetail: (id) => api.get(`/attendance/admin/staff/${id}/detail`),
    updateStaff: (id, data) => api.patch(`/attendance/admin/staff/${id}`, data),
    deleteStaff: (id, confirm) => api.delete(`/attendance/admin/staff/${id}`, { data: { confirm } }),
    daily: (params) => api.get('/attendance/admin/attendance/daily', { params }),
    logs: (params) => api.get('/attendance/admin/attendance', { params }),
    csv: (params) => api.get('/attendance/admin/attendance.csv', { params, responseType: 'blob' }),
    qr: (size = 280) => api.get('/attendance/admin/qr', { params: { size } }),
    rotateQr: (size = 280) => api.post('/attendance/admin/qr/rotate', {}, { params: { size } }),
    presence: () => api.get('/attendance/admin/settings/presence'),
    savePresence: (data) => api.put('/attendance/admin/settings/presence', data),
};

const withDevice = (body = {}) => ({ ...body, deviceToken: deviceTokenStore.get() || undefined });

export const attendanceScanApi = {
    status: () => scanClient.post('/attendance/scan/status', withDevice()),
    register: (data) => scanClient.post('/attendance/scan/register', withDevice(data)),
    checkin: (data) => scanClient.post('/attendance/scan/checkin', withDevice(data)),
    checkinStart: (data) => scanClient.post('/attendance/scan/checkin/start', withDevice(data)),
    passkeyOptions: () => scanClient.post('/attendance/scan/passkey/register/options', withDevice()),
    passkeyVerify: (response) => scanClient.post('/attendance/scan/passkey/register/verify', withDevice({ response })),
    passkeyHelp: () => scanClient.post('/attendance/scan/passkey/help', withDevice()),
};

export function formatTime(iso) {
    if (!iso) return '—';
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return '—';
    return dt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

export function formatDateTime(iso) {
    if (!iso) return '—';
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return '—';
    return dt.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function formatMinutes(total) {
    if (!total || total <= 0) return '—';
    const h = Math.floor(total / 60);
    const m = total % 60;
    if (h === 0) return `${m}m`;
    return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function qrSrc(svg) {
    return svg ? `data:image/svg+xml;utf8,${encodeURIComponent(svg)}` : '';
}
