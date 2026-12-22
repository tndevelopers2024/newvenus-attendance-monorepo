import axios from 'axios';

const api = axios.create({
    baseURL: import.meta.env.VITE_API_URL || 'http://localhost:5000/api'
});

// Add interceptor for JWT
api.interceptors.request.use((config) => {
    const token = localStorage.getItem('token');
    if (token) {
        config.headers.Authorization = `Bearer ${token}`;
    }
    
    // Impersonate doctor ID for superadmin if set in localStorage
    const viewAsDoctorId = localStorage.getItem('viewAsDoctorId');
    if (viewAsDoctorId) {
        config.headers['X-Doctor-Id'] = viewAsDoctorId;
    }
    
    return config;
});

// Patient API
export const patientApi = {
    getHistory: () => api.get('/patient/history'),
    getDoctors: () => api.get('/patient/doctors'),
    getDepartments: () => api.get('/patient/departments'),
    getAppointments: () => api.get('/patient/appointments'),
    // bookAppointment: (data) => api.post('/patient/appointments', data), // Disabled
    uploadReport: (formData) => api.post('/patient/reports', formData),
};

// Doctor API
export const doctorApi = {
    getAppointments: () => api.get('/doctor/appointments'),
    updateAppointment: (id, data) => api.put(`/doctor/appointments/${id}`, data),
    getPatients: () => api.get('/doctor/patients'),
    getPatientHistory: (id) => api.get(`/doctor/patients/${id}/history`),
    createAppointmentForPatient: (patientId, data) => api.post(`/doctor/patients/${patientId}/appointments`, data),
    createPrescription: (data) => {
        return api.post('/doctor/prescriptions', data);
    },
    searchMedications: (query) => api.get(`/doctor/medications/search?query=${query}`),
    saveDraft: (appointmentId, data) => api.post(`/doctor/appointments/${appointmentId}/draft`, data),
    saveTemplate: (data) => api.post('/doctor/templates', data),
    getTemplates: (doctorId) => api.get(`/doctor/templates${doctorId ? `?doctorId=${doctorId}` : ''}`),
    updateTemplate: (id, data) => api.put(`/doctor/templates/${id}`, data),
    deleteTemplate: (id) => api.delete(`/doctor/templates/${id}`),
    getPrescriptionByAppointment: (id) => api.get(`/doctor/appointments/${id}/prescription`),
    updatePaymentStatus: (id, status) => api.patch(`/doctor/appointments/${id}/payment`, { status }),
    reorderAppointments: (orderedIds) => api.put('/doctor/appointments/reorder', { orderedIds }),
    sharePrescription: (id, email) => api.post(`/doctor/prescriptions/${id}/share`, { email }),
};

// Admin API
export const adminApi = {
    getUsers: () => api.get('/admin/users'),
    getUserById: (id) => api.get(`/admin/users/${id}`),
    updateUser: (id, data) => api.put(`/admin/users/${id}`, data),
    deleteUser: (id) => api.delete(`/admin/users/${id}`),
    restoreUser: (id) => api.put(`/admin/users/${id}/restore`),
    toggleUserLock: (id) => api.put(`/admin/users/${id}/lock`),
    createDoctor: (data) => api.post('/admin/doctors', data),
    createPatient: (data) => api.post('/admin/patients', data),
    lookupPatientsByPhone: (phone) => api.get('/admin/patients/lookup', { params: { phone } }),
    getDepartments: () => api.get('/admin/departments'),
    createDepartment: (data) => api.post('/admin/departments', data),
    getInvoices: () => api.get('/admin/invoices'),
    getAuditLogs: () => api.get('/admin/logs'),
    getAppointments: () => api.get('/admin/appointments'),
    assignAppointment: (data) => api.post('/admin/appointments', data),
    updateAppointmentDate: (id, date) => api.put(`/admin/appointments/${id}/date`, { date }),
    deleteAppointment: (id) => api.delete(`/admin/appointments/${id}`),
    updateInvoiceStatus: (id, status) => api.patch(`/admin/invoices/${id}/status`, { status }),
    getPrescriptionByAppointment: (id) => api.get(`/admin/appointments/${id}/prescription`),
    sharePrescription: (id, email) => api.post(`/doctor/prescriptions/${id}/share`, { email }),
    createPharmacyUser: (data) => api.post('/admin/pharmacy', data),
};

// Pharmacy API
export const pharmacyApi = {
    getDrugs: (params) => api.get('/pharmacy/drugs', { params }),
    addDrug: (data) => api.post('/pharmacy/drugs', data),
    bulkUpload: (formDataOrData, isFile) => isFile
        ? api.post('/pharmacy/drugs/bulk-upload', formDataOrData, { headers: { 'Content-Type': 'multipart/form-data' } })
        : api.post('/pharmacy/drugs/bulk-upload', formDataOrData),
    updateDrug: (id, data) => api.put(`/pharmacy/drugs/${id}`, data),
    toggleStatus: (id) => api.patch(`/pharmacy/drugs/${id}/status`),
    deleteDrug: (id) => api.delete(`/pharmacy/drugs/${id}`),
    bulkDelete: (ids) => api.post('/pharmacy/drugs/bulk-delete', { ids }),
    getStats: () => api.get('/pharmacy/stats'),
    downloadSampleCsv: () => api.get('/pharmacy/sample-csv', { responseType: 'blob' }),
    syncDoctorDrugs: () => api.post('/pharmacy/sync-doctor-drugs'),
};

// Auth API
export const authApi = {
    login: (data) => api.post('/auth/login', data),
    forgotPassword: (data) => api.post('/auth/forgot-password', data),
    resetPassword: (data) => api.post('/auth/reset-password', data),
    verifyOTP: (data) => api.post('/auth/verify-otp', data),
};

export default api;
