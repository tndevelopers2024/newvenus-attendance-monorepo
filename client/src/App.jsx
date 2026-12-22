import { useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import Login from './pages/auth/Login';
import Register from './pages/auth/Register';
// Removed: import PatientDashboard from './pages/patient/PatientDashboard';
// Removed: import MedicalHistory from './pages/patient/MedicalHistory';
// Removed: import TestReports from './pages/patient/TestReports';
import DoctorDashboard from './pages/doctor/DoctorDashboard';
import Appointments from './pages/doctor/Appointments';
import Patients from './pages/doctor/Patients';
import PatientPrescriptionsPage from './pages/doctor/PatientPrescriptionsPage';
import ClinicalSession from './pages/doctor/ClinicalSession';
import AdminDashboard from './pages/admin/AdminDashboard';
import AppointmentAssignment from './pages/admin/AppointmentAssignment';
import PatientRegistration from './pages/admin/PatientRegistration';
import AppointmentList from './pages/admin/AppointmentList';
import UserManager from './pages/admin/UserManager';
import BillingManager from './pages/admin/BillingManager';
import SystemLogs from './pages/admin/SystemLogs';
import DoctorRegistration from './pages/admin/DoctorRegistration';
import PharmacyDashboard from './pages/pharmacy/PharmacyDashboard';
import ForgotPassword from './pages/auth/ForgotPassword';
import ResetPassword from './pages/auth/ResetPassword';
import NotFound from './pages/NotFound';
import StaffAttendance from './pages/admin/attendance/StaffAttendance';
import AttendanceKiosk from './pages/admin/attendance/AttendanceKiosk';
import StaffScan from './pages/attendance/StaffScan';
import { Toaster } from 'react-hot-toast';
import AppLoader from './components/shared/AppLoader';

// Initialize QueryClient
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const PrivateRoute = ({ children, role }) => {
  const { user, loading } = useAuth();

  if (loading) return <AppLoader />;
  if (!user) return <Navigate to="/login" />;
  
  if (role) {
    const roles = Array.isArray(role) ? role : [role];
    if (!roles.includes(user.role)) {
      if (user.role === 'doctor') return <Navigate to="/doctor" />;
      if (user.role === 'superadmin' || user.role === 'admin') return <Navigate to="/admin" />;
      if (user.role === 'pharmacy') return <Navigate to="/pharmacy" />;
      return <Navigate to="/login" />;
    }
  }

  return children;
};

function App() {
  useEffect(() => {

    let protectionEnabled = true;

    const handleContextMenu = (e) => {
      if (protectionEnabled) e.preventDefault();
    };
    
    const handleKeyDown = (e) => {
      // Secret developer shortcut to toggle protection: Ctrl + Shift + X
      if (e.ctrlKey && e.shiftKey && (e.key === 'X' || e.key === 'x')) {
        protectionEnabled = !protectionEnabled;
        console.log(`Developer mode ${protectionEnabled ? 'disabled' : 'enabled'}`);
        return;
      }

      if (!protectionEnabled) return;

      if (
        e.key === 'F12' ||
        (e.ctrlKey && e.shiftKey && (e.key === 'I' || e.key === 'i')) ||
        (e.ctrlKey && e.shiftKey && (e.key === 'J' || e.key === 'j')) ||
        (e.ctrlKey && e.shiftKey && (e.key === 'C' || e.key === 'c')) ||
        (e.ctrlKey && (e.key === 'U' || e.key === 'u')) ||
        (e.metaKey && e.altKey && (e.key === 'I' || e.key === 'i')) ||
        (e.metaKey && e.altKey && (e.key === 'J' || e.key === 'j')) ||
        (e.metaKey && e.altKey && (e.key === 'C' || e.key === 'c')) ||
        (e.metaKey && (e.key === 'U' || e.key === 'u'))
      ) {
        e.preventDefault();
      }
    };

    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <Toaster position="top-right" />
      <Router future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            {/* <Route path="/register" element={<Register />} /> */}
            <Route path="/" element={<Navigate to="/login" />} />

            {/* Patient Portal Disabled */}
            {/* 
            <Route path="/patient" element={
              <PrivateRoute role="patient"><PatientDashboard /></PrivateRoute>
            } />
            <Route path="/patient/history" element={
              <PrivateRoute role="patient"><MedicalHistory /></PrivateRoute>
            } />
            <Route path="/patient/reports" element={
              <PrivateRoute role="patient"><TestReports /></PrivateRoute>
            } /> 
            */}

            {/* Doctor Portal */}
            <Route path="/doctor" element={
              <PrivateRoute role={['doctor', 'superadmin']}><DoctorDashboard /></PrivateRoute>
            } />
            <Route path="/doctor/appointments" element={
              <PrivateRoute role={['doctor', 'superadmin']}><Appointments /></PrivateRoute>
            } />
            <Route path="/doctor/patients" element={
              <PrivateRoute role={['doctor', 'superadmin']}><Patients /></PrivateRoute>
            } />
            <Route path="/doctor/patients/:id" element={
              <PrivateRoute role={['doctor', 'superadmin']}><PatientPrescriptionsPage /></PrivateRoute>
            } />
            <Route path="/doctor/session/:appointmentId" element={
              <PrivateRoute role={['doctor', 'superadmin']}><ClinicalSession /></PrivateRoute>
            } />

            {/* Admin Portal */}
            <Route path="/admin" element={
              <PrivateRoute role={['superadmin', 'admin']}><AdminDashboard /></PrivateRoute>
            } />
            <Route path="/admin/users" element={
              <PrivateRoute role="superadmin"><UserManager defaultFilter="all" /></PrivateRoute>
            } />
            <Route path="/admin/doctors" element={
              <PrivateRoute role="superadmin"><UserManager defaultFilter="doctor" /></PrivateRoute>
            } />
            <Route path="/admin/patients" element={
              <PrivateRoute role="superadmin"><UserManager defaultFilter="patient" /></PrivateRoute>
            } />
            <Route path="/admin/patients/register" element={
              <PrivateRoute role={['superadmin', 'admin']}><PatientRegistration /></PrivateRoute>
            } />
            <Route path="/admin/appointments" element={
              <PrivateRoute role={['superadmin', 'admin']}><AppointmentAssignment /></PrivateRoute>
            } />
            <Route path="/admin/appointments/list" element={
              <PrivateRoute role={['superadmin', 'admin']}><AppointmentList /></PrivateRoute>
            } />
            <Route path="/admin/billing" element={
              <PrivateRoute role="superadmin"><BillingManager /></PrivateRoute>
            } />
            <Route path="/admin/logs" element={
              <PrivateRoute role="superadmin"><SystemLogs /></PrivateRoute>
            } />
            <Route path="/admin/doctors/register" element={
              <PrivateRoute role="superadmin"><DoctorRegistration /></PrivateRoute>
            } />

            {/* Staff Attendance (QR check-in) */}
            <Route path="/admin/attendance" element={
              <PrivateRoute role={['superadmin', 'admin']}><StaffAttendance /></PrivateRoute>
            } />
            <Route path="/admin/attendance/kiosk" element={
              <PrivateRoute role={['superadmin', 'admin']}><AttendanceKiosk /></PrivateRoute>
            } />
            <Route path="/scan" element={<StaffScan />} />

            {/* Pharmacy Portal */}
            <Route path="/pharmacy" element={
              <PrivateRoute role={['pharmacy', 'superadmin']}><PharmacyDashboard /></PrivateRoute>
            } />
            
            {/* 404 Route */}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </AuthProvider>
      </Router>
    </QueryClientProvider>
  );
}

export default App;
