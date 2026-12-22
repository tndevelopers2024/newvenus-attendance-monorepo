import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
    User,
    UserPlus,
    Mail,
    Phone,
    Key,
    CheckCircle2,
    ChevronLeft,
    ShieldCheck,
    AlertCircle,
    Calendar,
    Users,
    Briefcase,
    Search,
    Edit3
} from 'lucide-react';
import { motion } from 'framer-motion';
import { Link, useNavigate } from 'react-router-dom';
import { adminApi } from '../../services/api';
import DashboardLayout from '../../components/layout/DashboardLayout';
import { FormSection, Field } from '../../components/shared/FormKit';

const PatientRegistration = () => {
    const navigate = useNavigate();
    const [formData, setFormData] = useState({
        name: '',
        email: '',
        phone: '',
        age: '',
        gender: '',
        occupation: ''
    });

    const [error, setError] = useState('');
    // Step 1: phone verification. 'phone' -> 'matches' (existing patients found) -> 'form'
    const [step, setStep] = useState('phone');
    const [matches, setMatches] = useState([]);

    const phoneDigits = formData.phone.replace(/\D/g, '');
    const phoneValid = phoneDigits.length >= 10;

    const lookup = useMutation({
        mutationFn: (phone) => adminApi.lookupPatientsByPhone(phone).then(r => r.data),
        onSuccess: (patients) => {
            setMatches(patients);
            setStep(patients.length ? 'matches' : 'form');
        },
        onError: (err) => {
            setError(err.response?.data?.message || 'Could not verify phone number.');
        }
    });

    const handleVerify = (e) => {
        e.preventDefault();
        setError('');
        lookup.mutate(formData.phone);
    };

    const changeNumber = () => {
        setStep('phone');
        setMatches([]);
        setError('');
    };

    const mutation = useMutation({
        mutationFn: adminApi.createPatient,
        onSuccess: () => {
            navigate('/admin/users');
        },
        onError: (err) => {
            setError(err.response?.data?.message || 'Failed to create patient account.');
        }
    });

    const handleSubmit = (e) => {
        e.preventDefault();
        setError('');
        mutation.mutate(formData);
    };


    return (
        <DashboardLayout>
            <div className="w-full max-w-[1200px] mx-auto">
                <div className="mb-5 flex items-center gap-3">
                    <Link to="/admin" className="ui-icon-btn !bg-white border border-line">
                        <ChevronLeft className="w-5 h-5" />
                    </Link>
                    <div>
                        <h1 className="page-title">Add New Patient</h1>
                        <p className="page-sub !mt-0.5">Register a new patient or book a visit for someone already on file</p>
                    </div>
                </div>

                <form onSubmit={handleVerify} className="ui-card p-6 md:p-8">
                    <div className="flex items-start gap-4">
                        <span className="w-11 h-11 rounded-xl bg-primary-50 text-primary-700 flex items-center justify-center flex-shrink-0">
                            <Phone className="w-5 h-5" />
                        </span>
                        <div className="min-w-0">
                            <h2 className="text-base font-bold text-ink">Start with the phone number</h2>
                            <p className="text-[13px] text-muted mt-1">We'll check whether the patient, or someone from the same family, is already registered.</p>
                        </div>
                    </div>
                    <div className="mt-5 flex flex-col sm:flex-row gap-3 max-w-2xl">
                        <div className="relative flex-1">
                            <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-subtle pointer-events-none" />
                            <input
                                className="ui-input pl-10 !h-12 !text-base"
                                placeholder="Enter 10-digit phone number"
                                inputMode="tel"
                                autoFocus
                                value={formData.phone}
                                onChange={(e) => {
                                    setFormData({ ...formData, phone: e.target.value });
                                    if (step !== 'phone') { setStep('phone'); setMatches([]); }
                                    setError('');
                                }}
                            />
                        </div>
                        <button type="submit" disabled={!phoneValid || lookup.isPending} className="ui-btn-dark !h-12 !px-7 !text-sm">
                            <Search className="w-4 h-4" />
                            {lookup.isPending ? 'Checking...' : 'Check number'}
                        </button>
                    </div>
                    {step === 'phone' && error && (
                        <div className="mt-4 max-w-2xl p-3.5 bg-rose-50 border border-rose-200 text-rose-700 text-sm font-medium flex items-center gap-3 rounded-xl">
                            <AlertCircle className="w-4 h-4 flex-shrink-0" />
                            {error}
                        </div>
                    )}
                </form>

                {step === 'matches' && (
                    <div className="space-y-6 mt-6">
                        <div className="flex items-start justify-between gap-4">
                            <div>
                                <p className="text-xs font-semibold uppercase tracking-wider text-primary-700">Number verified</p>
                                <h2 className="text-xl font-bold text-ink mt-1">
                                    {matches.length} {matches.length === 1 ? 'patient' : 'patients'} registered on {formData.phone}
                                </h2>
                                <p className="text-sm text-slate-500 mt-1">Pick the person who is visiting today to book their appointment.</p>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                            {matches.map((p) => (
                                <div key={p._id} className="ui-card p-5 flex flex-col">
                                    <div className="flex items-center gap-3">
                                        <div className="w-12 h-12 rounded-full bg-primary-50 text-primary-700 font-bold flex items-center justify-center flex-shrink-0">
                                            {(p.name || '?').split(' ').filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase()}
                                        </div>
                                        <div className="min-w-0">
                                            <p className="text-base font-semibold text-ink truncate">{p.name}</p>
                                            <p className="text-sm text-slate-500">
                                                {[p.age ? `${p.age} yrs` : null, p.gender].filter(Boolean).join(' · ') || '—'}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="mt-4 flex items-center justify-between gap-2 text-xs text-slate-500">
                                        <span>Patient ID</span>
                                        <span className="font-mono font-semibold text-ink bg-slate-100 rounded-md px-2 py-1">{p.displayId}</span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => navigate('/admin/appointments', { state: { patientId: p._id } })}
                                        className="ui-btn-primary !h-11 w-full !text-sm mt-5"
                                    >
                                        <Calendar className="w-4 h-4" />
                                        Book appointment
                                    </button>
                                </div>
                            ))}
                        </div>

                        <div className="rounded-2xl border-2 border-dashed border-line bg-white px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center flex-shrink-0">
                                    <UserPlus className="w-5 h-5 text-slate-500" />
                                </div>
                                <div>
                                    <p className="text-sm font-semibold text-ink">Not one of these?</p>
                                    <p className="text-sm text-slate-500">Someone new is using {formData.phone}, such as a family member.</p>
                                </div>
                            </div>
                            <button type="button" onClick={() => setStep('form')} className="ui-btn-outline !h-11 !px-5 !text-sm flex-shrink-0">
                                <UserPlus className="w-4 h-4" />
                                Register a new patient
                            </button>
                        </div>
                    </div>
                )}

                {step === 'form' && (
                <form onSubmit={handleSubmit} className="ui-card overflow-hidden mt-6">
                    {error && (
                        <motion.div
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            className="m-6 mb-0 p-3.5 bg-rose-50 border border-rose-200 text-rose-700 text-sm font-medium flex items-center gap-3 rounded-xl"
                        >
                            <AlertCircle className="w-4 h-4 flex-shrink-0" />
                            {error}
                        </motion.div>
                    )}

                    <FormSection icon={User} title="Personal details" description="Basic information used to identify the patient across the clinic.">
                        <Field label="Full name" icon={User}>
                            <input
                                className="ui-input pl-10"
                                placeholder="Name"
                                required
                                value={formData.name}
                                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                            />
                        </Field>
                        <Field label="Occupation" optional icon={Briefcase}>
                            <input
                                className="ui-input pl-10"
                                placeholder="Occupation"
                                value={formData.occupation}
                                onChange={(e) => setFormData({ ...formData, occupation: e.target.value })}
                            />
                        </Field>
                        <Field label="Age" icon={Calendar}>
                            <input
                                type="number"
                                min="0"
                                className="ui-input pl-10"
                                placeholder="Age"
                                required
                                value={formData.age}
                                onChange={(e) => setFormData({ ...formData, age: e.target.value })}
                            />
                        </Field>
                        <Field label="Gender" icon={Users} select>
                            <select
                                className="ui-input pl-10 pr-10 appearance-none"
                                required
                                value={formData.gender}
                                onChange={(e) => setFormData({ ...formData, gender: e.target.value })}
                            >
                                <option value="" disabled>Select gender</option>
                                <option value="Male">Male</option>
                                <option value="Female">Female</option>
                                <option value="Other">Other</option>
                            </select>
                        </Field>
                    </FormSection>

                    <FormSection icon={Phone} title="Contact" description="Used for appointment communication and sharing prescriptions.">
                        <Field label="Phone number" icon={Phone}>
                            <div className="flex items-center gap-2">
                                <input
                                    className="ui-input pl-10 bg-slate-50"
                                    readOnly
                                    value={formData.phone}
                                />
                                <button type="button" onClick={changeNumber} className="ui-btn-outline !h-11 !px-3 !text-sm flex-shrink-0">Change</button>
                            </div>
                        </Field>
                        <Field label="Email address" optional icon={Mail}>
                            <input
                                type="email"
                                className="ui-input pl-10"
                                placeholder="Email"
                                value={formData.email}
                                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                            />
                        </Field>
                    </FormSection>

                    <div className="px-6 md:px-8 py-4 bg-slate-50 border-t border-line flex items-center justify-end gap-3">
                        <Link to="/admin" className="ui-btn-outline !h-11 !px-5">Cancel</Link>
                        <button
                            type="submit"
                            disabled={mutation.isPending}
                            className="ui-btn-dark !h-11 !px-6 !text-sm"
                        >
                            {mutation.isPending ? (
                                <>
                                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                    Onboarding...
                                </>
                            ) : (
                                <>
                                    <UserPlus className="w-4 h-4" />
                                    Complete Registration
                                </>
                            )}
                        </button>
                    </div>
                </form>
                )}
            </div>
        </DashboardLayout>
    );
};

export default PatientRegistration;
