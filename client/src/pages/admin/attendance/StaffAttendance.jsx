// Staff Attendance tab (QR check-in). Lives inside the CRM's DashboardLayout and uses the CRM login.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
    ClipboardCheck, Smartphone, Users, QrCode, MapPin, LayoutGrid, RefreshCw, Download, Maximize2, Search, UserPlus,
} from 'lucide-react';
import DashboardLayout from '../../../components/layout/DashboardLayout';
import AppLoader from '../../../components/shared/AppLoader';
import {
    attendanceAdminApi, attendanceError, formatDateTime, formatMinutes, formatTime, qrSrc,
} from '../../../services/attendanceApi';
import { Chip, EventPill, PasskeyPill, PresencePill, ReplacesNote, StatusPill } from './AttendancePills';
import StaffDetailDrawer from './StaffDetailDrawer';

const TABS = [
    { id: 'overview', label: 'Overview', icon: LayoutGrid },
    { id: 'devices', label: 'Phone approvals', icon: Smartphone },
    { id: 'attendance', label: 'Attendance', icon: ClipboardCheck },
    { id: 'staff', label: 'Staff', icon: Users },
    { id: 'qr', label: 'Live QR', icon: QrCode },
    { id: 'presence', label: 'Clinic presence', icon: MapPin },
];

const EMPTY_STAFF = { employeeCode: '', fullName: '', mobileNumber: '', department: '', roleTitle: '' };

const Panel = ({ title, subtitle, actions, children }) => (
    <section className="ui-card overflow-hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 px-5 py-4 border-b border-line">
            <div>
                <h2 className="text-base font-bold text-ink">{title}</h2>
                {subtitle && <p className="text-[13px] text-muted mt-0.5">{subtitle}</p>}
            </div>
            {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
        {children}
    </section>
);

const EmptyRow = ({ cols, text }) => (
    <tr><td colSpan={cols} className="text-center text-sm text-muted py-10!">{text}</td></tr>
);

const StaffCell = ({ staffId, name, code, sub, onOpen }) => (
    staffId ? (
        <button type="button" onClick={() => onOpen(staffId)} className="text-left group">
            <span className="block text-sm font-semibold text-ink group-hover:text-primary-700">{name}</span>
            <span className="block text-xs text-muted font-mono">{code}{sub ? `, ${sub}` : ''}</span>
        </button>
    ) : (
        <div>
            <span className="block text-sm font-semibold text-ink">{name}</span>
            <span className="block text-xs text-muted font-mono">{code}{sub ? `, ${sub}` : ''}</span>
        </div>
    )
);

const Segmented = ({ value, options, onChange }) => (
    <div className="inline-flex p-1 bg-slate-100 rounded-lg">
        {options.map((o) => (
            <button
                key={o.value}
                type="button"
                onClick={() => onChange(o.value)}
                className={`h-7 px-3 rounded-md text-xs font-semibold transition-colors ${value === o.value ? 'bg-white text-ink shadow-sm' : 'text-muted hover:text-ink'}`}
            >
                {o.label}
            </button>
        ))}
    </div>
);

const renderSession = (s) => {
    if (!s) return '—';
    const inStr = s.inAt ? formatTime(s.inAt) : '—';
    if (s.missingOut) {
        return (
            <span className="inline-flex items-center gap-2 tabular-nums">
                {inStr} – <Chip tone="red">No check-out</Chip>
            </span>
        );
    }
    return <span className="tabular-nums">{inStr} – {s.outAt ? formatTime(s.outAt) : '—'}</span>;
};

const StaffAttendance = () => {
    const [tab, setTab] = useState('overview');
    const [overview, setOverview] = useState(null);
    const [loadError, setLoadError] = useState('');

    const [devices, setDevices] = useState([]);
    const [deviceFilter, setDeviceFilter] = useState('all');

    const [attendanceView, setAttendanceView] = useState('daily');
    const [dailyRows, setDailyRows] = useState([]);
    const [logs, setLogs] = useState([]);
    const [logDate, setLogDate] = useState('');
    const [logType, setLogType] = useState('');
    const [logMethod, setLogMethod] = useState('');
    const [logSearch, setLogSearch] = useState('');

    const [staffList, setStaffList] = useState([]);
    const [staffSearch, setStaffSearch] = useState('');
    const [staffForm, setStaffForm] = useState(EMPTY_STAFF);
    const [savingStaff, setSavingStaff] = useState(false);

    const [qrData, setQrData] = useState(null);
    const [qrSecondsLeft, setQrSecondsLeft] = useState(null);

    const [presenceForm, setPresenceForm] = useState(null);
    const [savingPresence, setSavingPresence] = useState(false);

    const [selectedStaffId, setSelectedStaffId] = useState(null);

    const fail = useCallback((err) => toast.error(attendanceError(err).message), []);

    const loadOverview = useCallback(async () => {
        try {
            const { data } = await attendanceAdminApi.overview();
            setOverview(data);
            setQrData(data.kiosk);
            setLoadError('');
        } catch (err) {
            setLoadError(attendanceError(err).message);
        }
    }, []);

    const loadDevices = useCallback(async () => {
        try {
            const { data } = await attendanceAdminApi.devices(deviceFilter);
            setDevices(data.devices);
        } catch (err) { fail(err); }
    }, [deviceFilter, fail]);

    const loadAttendance = useCallback(async () => {
        const common = {};
        if (logDate) common.date = logDate;
        if (logMethod) common.method = logMethod;
        if (logSearch.trim()) common.q = logSearch.trim();
        try {
            const [daily, raw] = await Promise.all([
                attendanceAdminApi.daily(common),
                attendanceAdminApi.logs({ ...common, ...(logType ? { type: logType } : {}) }),
            ]);
            setDailyRows(daily.data.rows);
            setLogs(raw.data.logs);
        } catch (err) { fail(err); }
    }, [logDate, logMethod, logSearch, logType, fail]);

    const loadStaff = useCallback(async () => {
        try {
            const { data } = await attendanceAdminApi.staff(staffSearch.trim());
            setStaffList(data.staff);
        } catch (err) { fail(err); }
    }, [staffSearch, fail]);

    const loadQr = useCallback(async () => {
        try {
            const { data } = await attendanceAdminApi.qr(280);
            setQrData(data.kiosk);
        } catch (err) { fail(err); }
    }, [fail]);

    const loadPresence = useCallback(async () => {
        try {
            const { data } = await attendanceAdminApi.presence();
            const s = data.settings;
            setPresenceForm({
                clinicName: s.clinicName,
                allowedIpsText: s.allowedIps.join('\n'),
                latitude: s.latitude === null || s.latitude === undefined ? '' : String(s.latitude),
                longitude: s.longitude === null || s.longitude === undefined ? '' : String(s.longitude),
                radiusMeters: String(s.radiusMeters),
                locationConfigured: Boolean(s.locationConfigured),
                detectedClientIp: s.detectedClientIp || '',
                loopbackIgnored: Boolean(s.loopbackIgnored),
            });
        } catch (err) { fail(err); }
    }, [fail]);

    useEffect(() => { loadOverview(); }, [loadOverview]);

    // Live QR countdown and auto refresh when the window rotates.
    useEffect(() => {
        if (!qrData?.rotatesAt) return undefined;
        const rotatesAtMs = new Date(qrData.rotatesAt).getTime();
        const update = () => setQrSecondsLeft(Math.max(0, Math.ceil((rotatesAtMs - Date.now()) / 1000)));
        update();
        const tick = setInterval(update, 250);
        const refresh = setTimeout(() => {
            if (tab === 'overview' || tab === 'qr') loadQr();
        }, Math.max(250, rotatesAtMs - Date.now() + 80));
        return () => { clearInterval(tick); clearTimeout(refresh); };
    }, [qrData?.rotatesAt, qrData?.token, tab, loadQr]);

    useEffect(() => {
        if (!overview) return;
        if (tab === 'devices') loadDevices();
        if (tab === 'attendance') loadAttendance();
        if (tab === 'staff') loadStaff();
        if (tab === 'qr') loadQr();
        if (tab === 'presence') loadPresence();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tab, Boolean(overview), loadDevices, loadAttendance, loadStaff, loadPresence]);

    const refreshCurrent = async () => {
        await loadOverview();
        if (tab === 'devices') await loadDevices();
        if (tab === 'attendance') await loadAttendance();
        if (tab === 'staff') await loadStaff();
    };

    const handleDeviceAction = async (id, action) => {
        try {
            const { data } = await attendanceAdminApi.deviceAction(id, action);
            const messages = {
                approve: data.replacedPhones?.length ? `Phone approved. Old phone ${data.replacedPhones.join(', ')} revoked.` : 'Phone approved',
                revoke: 'Phone revoked',
                pending: 'Moved to pending',
                'allow-no-passkey': 'This phone can check in without passkey',
                'require-passkey': 'Passkey required again for this phone',
                'reset-passkey': 'Passkey removed. Staff must set it up again.',
            };
            toast.success(messages[action] || 'Saved');
            await Promise.all([loadOverview(), tab === 'devices' ? loadDevices() : Promise.resolve()]);
        } catch (err) { fail(err); }
    };

    const handleRotateQr = async () => {
        try {
            const { data } = await attendanceAdminApi.rotateQr(280);
            setQrData(data.kiosk);
            toast.success('New QR shown');
        } catch (err) { fail(err); }
    };

    const handleAddStaff = async (e) => {
        e.preventDefault();
        setSavingStaff(true);
        try {
            await attendanceAdminApi.addStaff(staffForm);
            setStaffForm(EMPTY_STAFF);
            toast.success('Staff member added');
            await Promise.all([loadStaff(), loadOverview()]);
        } catch (err) { fail(err); } finally { setSavingStaff(false); }
    };

    const handleToggleStaff = async (member) => {
        try {
            await attendanceAdminApi.updateStaff(member.id, { active: !member.active });
            toast.success(member.active ? 'Marked inactive' : 'Marked active');
            await Promise.all([loadStaff(), loadOverview()]);
        } catch (err) { fail(err); }
    };

    const handleExportCsv = async () => {
        try {
            const { data } = await attendanceAdminApi.csv(logDate ? { date: logDate } : {});
            const url = URL.createObjectURL(data);
            const a = document.createElement('a');
            a.href = url;
            a.download = `staff-attendance${logDate ? `-${logDate}` : ''}.csv`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
        } catch (err) { fail(err); }
    };

    const handleSavePresence = async (e) => {
        e.preventDefault();
        const lat = presenceForm.latitude.trim();
        const lng = presenceForm.longitude.trim();
        if (!lat || !lng) {
            toast.error('Enter both clinic latitude and longitude.');
            return;
        }
        setSavingPresence(true);
        try {
            const ips = presenceForm.allowedIpsText.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
            await attendanceAdminApi.savePresence({
                clinicName: presenceForm.clinicName,
                allowedIps: ips,
                latitude: Number(lat),
                longitude: Number(lng),
                radiusMeters: Number(presenceForm.radiusMeters),
            });
            toast.success('Clinic presence saved');
            await Promise.all([loadPresence(), loadOverview()]);
        } catch (err) { fail(err); } finally { setSavingPresence(false); }
    };

    const handleAddCurrentIp = () => {
        const ip = presenceForm?.detectedClientIp;
        if (!ip) return;
        const list = presenceForm.allowedIpsText.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
        if (!list.includes(ip)) setPresenceForm((p) => ({ ...p, allowedIpsText: [...list, ip].join('\n') }));
    };

    const qrPanel = (size) => (
        <div className="flex flex-col items-center gap-4 p-6">
            <div className="p-3 bg-white border border-line rounded-2xl">
                {qrData ? (
                    <img src={qrSrc(qrData.qrSvg)} alt="Live staff check-in QR" style={{ width: size, height: size }} />
                ) : (
                    <div style={{ width: size, height: size }} className="flex items-center justify-center text-sm text-muted">Loading QR…</div>
                )}
            </div>
            <p className="text-sm text-muted tabular-nums">
                {qrData ? `Changes in ${qrSecondsLeft ?? qrData.rotateSeconds}s (every ${qrData.rotateSeconds}s, ${qrData.graceSeconds}s grace)` : ''}
            </p>
            <div className="flex flex-wrap gap-2 justify-center">
                <button type="button" className="ui-btn-outline" onClick={handleRotateQr}><RefreshCw className="w-4 h-4" /> New QR now</button>
                <Link to="/admin/attendance/kiosk" className="ui-btn-dark"><Maximize2 className="w-4 h-4" /> Open kiosk screen</Link>
            </div>
        </div>
    );

    if (!overview) {
        return (
            <DashboardLayout>
                <div className="max-w-7xl mx-auto py-8">
                    {loadError ? (
                        <div className="ui-card p-8 text-center">
                            <p className="text-ink font-semibold">Couldn't load staff attendance.</p>
                            <p className="text-sm text-muted mt-1">{loadError}</p>
                            <button type="button" className="ui-btn-primary mt-4" onClick={loadOverview}>Try again</button>
                        </div>
                    ) : (
                        <AppLoader fullScreen={false} compact label="Loading attendance" />
                    )}
                </div>
            </DashboardLayout>
        );
    }

    const m = overview.metrics;
    const stats = [
        { label: 'Checked in today', value: m.presentToday },
        { label: 'Checked out today', value: m.checkedOutToday },
        { label: 'Phones waiting', value: m.pendingApprovals, tone: m.pendingApprovals > 0 ? 'text-amber-600' : '' },
        { label: 'Approved phones', value: m.approvedDevices },
        { label: 'Active staff', value: m.totalStaff },
    ];

    return (
        <DashboardLayout>
            <div className="max-w-7xl mx-auto py-6 space-y-6">
                <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                    <div>
                        <h1 className="page-title">Staff Attendance</h1>
                        <p className="page-sub">Nurses and front desk check in and out by scanning the live QR at reception. Today: {overview.today}</p>
                    </div>
                    <div className="flex gap-2">
                        <button type="button" className="ui-btn-outline" onClick={refreshCurrent}><RefreshCw className="w-4 h-4" /> Refresh</button>
                        <Link to="/admin/attendance/kiosk" className="ui-btn-dark"><QrCode className="w-4 h-4" /> Kiosk QR</Link>
                    </div>
                </div>

                {!overview.presence.locationConfigured && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-sm px-4 py-3">
                        Clinic location isn't set yet, so staff off the clinic Wi-Fi can't check in.{' '}
                        <button type="button" className="font-semibold underline" onClick={() => setTab('presence')}>Set it in Clinic presence</button>.
                    </div>
                )}

                <div className="flex gap-1 overflow-x-auto custom-scrollbar border-b border-line">
                    {TABS.map((t) => (
                        <button
                            key={t.id}
                            type="button"
                            onClick={() => setTab(t.id)}
                            className={`inline-flex items-center gap-2 px-4 h-10 text-sm font-semibold border-b-2 -mb-px whitespace-nowrap transition-colors ${tab === t.id ? 'border-primary-600 text-primary-700' : 'border-transparent text-muted hover:text-ink'}`}
                        >
                            <t.icon className="w-4 h-4" />
                            {t.label}
                            {t.id === 'devices' && m.pendingApprovals > 0 && (
                                <span className="ml-1 min-w-5 h-5 px-1.5 rounded-full bg-amber-500 text-white text-[11px] leading-5 text-center">{m.pendingApprovals}</span>
                            )}
                        </button>
                    ))}
                </div>

                {tab === 'overview' && (
                    <>
                        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                            {stats.map((s) => (
                                <div key={s.label} className="ui-card p-4">
                                    <p className="label-caps">{s.label}</p>
                                    <p className={`text-2xl font-bold mt-1 tabular-nums ${s.tone || 'text-ink'}`}>{s.value}</p>
                                </div>
                            ))}
                        </div>
                        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-6">
                            <div className="space-y-6">
                                <Panel
                                    title="Phones waiting for approval"
                                    subtitle="Ask the staff member to show their phone and match the pairing code before approving. One phone per staff: approving a new phone revokes the old one."
                                    actions={<button type="button" className="ui-btn-soft" onClick={() => setTab('devices')}>All phones</button>}
                                >
                                    <div className="overflow-x-auto">
                                        <table className="ui-table w-full">
                                            <thead><tr><th>Staff</th><th>Mobile</th><th>Phone</th><th>Code</th><th className="text-right!">Action</th></tr></thead>
                                            <tbody>
                                                {overview.pendingDevices.length === 0 ? <EmptyRow cols={5} text="No phones waiting." /> : overview.pendingDevices.map((d) => (
                                                    <tr key={d.id}>
                                                        <td><StaffCell staffId={d.staffId} name={d.staffName} code={d.employeeCode} sub={d.department} onOpen={setSelectedStaffId} /></td>
                                                        <td className="font-mono text-sm">{d.mobileNumber || '—'}</td>
                                                        <td className="text-sm">{d.deviceLabel}<ReplacesNote device={d} /></td>
                                                        <td className="font-mono text-sm font-semibold">{d.pairingCode}</td>
                                                        <td className="text-right">
                                                            <div className="inline-flex gap-2">
                                                                <button type="button" className="ui-btn-success" onClick={() => handleDeviceAction(d.id, 'approve')}>{d.replacesPhone ? 'Approve & replace' : 'Approve'}</button>
                                                                <button type="button" className="ui-btn-outline" onClick={() => handleDeviceAction(d.id, 'revoke')}>Reject</button>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </Panel>
                                <Panel
                                    title="Today's scans"
                                    actions={<button type="button" className="ui-btn-soft" onClick={() => setTab('attendance')}>Full attendance</button>}
                                >
                                    <div className="overflow-x-auto">
                                        <table className="ui-table w-full">
                                            <thead><tr><th>Time</th><th>Staff</th><th>Event</th><th>Presence</th></tr></thead>
                                            <tbody>
                                                {overview.recentAttendance.length === 0 ? <EmptyRow cols={4} text="No scans yet today." /> : overview.recentAttendance.map((r) => (
                                                    <tr key={r.id}>
                                                        <td className="tabular-nums text-sm">{formatTime(r.recordedAt)}</td>
                                                        <td><StaffCell staffId={r.staffId} name={r.staffName} code={r.employeeCode} onOpen={setSelectedStaffId} /></td>
                                                        <td><EventPill eventType={r.eventType} /></td>
                                                        <td><PresencePill method={r.presenceMethod} distanceMeters={r.distanceMeters} /></td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </Panel>
                            </div>
                            <Panel title="Reception live QR" subtitle="Staff scan this with their phone camera.">
                                {qrPanel(220)}
                            </Panel>
                        </div>
                    </>
                )}

                {tab === 'devices' && (
                    <Panel
                        title="Phone approvals"
                        subtitle="One active phone per staff. Approving a new phone revokes the old one. Match the pairing code on the staff phone in person."
                        actions={<Segmented value={deviceFilter} onChange={setDeviceFilter} options={['all', 'pending', 'approved', 'revoked'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))} />}
                    >
                        <div className="overflow-x-auto">
                            <table className="ui-table w-full">
                                <thead><tr><th>Staff</th><th>Mobile</th><th>Phone</th><th>Code</th><th>Status</th><th>Passkey</th><th>Requested</th><th className="text-right!">Action</th></tr></thead>
                                <tbody>
                                    {devices.length === 0 ? <EmptyRow cols={8} text="No phones match this filter." /> : devices.map((d) => (
                                        <tr key={d.id}>
                                            <td><StaffCell staffId={d.staffId} name={d.staffName} code={d.employeeCode} sub={d.department} onOpen={setSelectedStaffId} /></td>
                                            <td className="font-mono text-sm">{d.mobileNumber || '—'}</td>
                                            <td className="text-sm">{d.deviceLabel}{d.reviewNote && <span className="block text-xs text-muted">{d.reviewNote}</span>}<ReplacesNote device={d} /></td>
                                            <td className="font-mono text-sm font-semibold">{d.pairingCode}</td>
                                            <td><StatusPill status={d.status} /></td>
                                            <td><PasskeyPill device={d} /></td>
                                            <td className="text-sm tabular-nums">{formatDateTime(d.createdAt)}</td>
                                            <td className="text-right">
                                                <div className="inline-flex gap-2">
                                                    {d.status === 'pending' && <button type="button" className="ui-btn-success" onClick={() => handleDeviceAction(d.id, 'approve')}>{d.replacesPhone ? 'Approve & replace' : 'Approve'}</button>}
                                                    {d.status === 'approved' && !d.passkeyExempt && !d.passkeyEnrolled && <button type="button" className="ui-btn-warn" onClick={() => handleDeviceAction(d.id, 'allow-no-passkey')}>Allow without passkey</button>}
                                                    {d.status === 'approved' && d.passkeyExempt && <button type="button" className="ui-btn-soft" onClick={() => handleDeviceAction(d.id, 'require-passkey')}>Require passkey</button>}
                                                    {d.status === 'approved' && d.passkeyEnrolled && <button type="button" className="ui-btn-outline" onClick={() => handleDeviceAction(d.id, 'reset-passkey')}>Reset passkey</button>}
                                                    {d.status !== 'revoked' && <button type="button" className="ui-btn-outline" onClick={() => handleDeviceAction(d.id, 'revoke')}>Revoke</button>}
                                                    {d.status === 'revoked' && <button type="button" className="ui-btn-soft" onClick={() => handleDeviceAction(d.id, 'approve')}>Restore</button>}
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </Panel>
                )}

                {tab === 'attendance' && (
                    <Panel
                        title="Attendance"
                        subtitle={attendanceView === 'daily'
                            ? 'One row per staff member per day: session 1, session 2 and total hours. Missing check-outs are marked.'
                            : 'Every scan, with how presence was checked.'}
                        actions={(
                            <>
                                <Segmented value={attendanceView} onChange={setAttendanceView} options={[{ value: 'daily', label: 'Daily summary' }, { value: 'raw', label: 'All scans' }]} />
                                <input type="date" className="ui-input w-auto! h-9!" value={logDate} onChange={(e) => setLogDate(e.target.value)} aria-label="Date" />
                                {attendanceView === 'raw' && (
                                    <select className="ui-input w-auto! h-9!" value={logType} onChange={(e) => setLogType(e.target.value)} aria-label="Event">
                                        <option value="">All events</option>
                                        <option value="check_in">Check in</option>
                                        <option value="check_out">Check out</option>
                                    </select>
                                )}
                                <select className="ui-input w-auto! h-9!" value={logMethod} onChange={(e) => setLogMethod(e.target.value)} aria-label="Presence">
                                    <option value="">Wi-Fi and GPS</option>
                                    <option value="clinic_ip">Clinic Wi-Fi</option>
                                    <option value="geo_radius">GPS</option>
                                </select>
                                <div className="relative">
                                    <Search className="w-4 h-4 text-subtle absolute left-3 top-1/2 -translate-y-1/2" />
                                    <input type="search" className="ui-input w-48! h-9! pl-9!" placeholder="Search staff" value={logSearch} onChange={(e) => setLogSearch(e.target.value)} />
                                </div>
                                <button type="button" className="ui-btn-outline" onClick={handleExportCsv}><Download className="w-4 h-4" /> CSV</button>
                            </>
                        )}
                    >
                        <div className="overflow-x-auto">
                            {attendanceView === 'daily' ? (
                                <table className="ui-table w-full">
                                    <thead><tr><th>Date</th><th>Staff</th><th>Session 1</th><th>Session 2</th><th>Total</th><th>Presence</th></tr></thead>
                                    <tbody>
                                        {dailyRows.length === 0 ? <EmptyRow cols={6} text="No attendance for these filters." /> : dailyRows.map((r) => (
                                            <tr key={r.key} className={r.hasMissingCheckout ? 'bg-rose-50/40' : ''}>
                                                <td className="tabular-nums text-sm">{r.date}</td>
                                                <td><StaffCell staffId={r.staffId} name={r.staffName} code={r.employeeCode} onOpen={setSelectedStaffId} /></td>
                                                <td className="text-sm">{renderSession(r.session1)}</td>
                                                <td className="text-sm">{renderSession(r.session2)}{r.extraSessionCount > 0 && <span className="block text-xs text-muted">+{r.extraSessionCount} more</span>}</td>
                                                <td className="tabular-nums text-sm font-semibold">{formatMinutes(r.totalMinutes)}</td>
                                                <td><div className="flex gap-1 flex-wrap">{r.methods.map((mm) => <PresencePill key={mm} method={mm} />)}</div></td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            ) : (
                                <table className="ui-table w-full">
                                    <thead><tr><th>Date</th><th>Time</th><th>Staff</th><th>Event</th><th>Presence</th><th>IP</th><th>Phone</th></tr></thead>
                                    <tbody>
                                        {logs.length === 0 ? <EmptyRow cols={7} text="No scans for these filters." /> : logs.map((r) => (
                                            <tr key={r.id}>
                                                <td className="tabular-nums text-sm">{r.localDate}</td>
                                                <td className="tabular-nums text-sm">{formatTime(r.recordedAt)}</td>
                                                <td><StaffCell staffId={r.staffId} name={r.staffName} code={r.employeeCode} onOpen={setSelectedStaffId} /></td>
                                                <td><EventPill eventType={r.eventType} /></td>
                                                <td><PresencePill method={r.presenceMethod} distanceMeters={r.distanceMeters} /></td>
                                                <td className="font-mono text-xs">{r.clientIp || '—'}</td>
                                                <td className="text-sm">{r.deviceLabel}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            )}
                        </div>
                    </Panel>
                )}

                {tab === 'staff' && (
                    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_360px] gap-6">
                        <Panel
                            title="Staff list"
                            subtitle="Staff are also added automatically when you approve their first phone."
                            actions={(
                                <div className="relative">
                                    <Search className="w-4 h-4 text-subtle absolute left-3 top-1/2 -translate-y-1/2" />
                                    <input type="search" className="ui-input w-56! h-9! pl-9!" placeholder="Search name, code, mobile" value={staffSearch} onChange={(e) => setStaffSearch(e.target.value)} />
                                </div>
                            )}
                        >
                            <div className="overflow-x-auto">
                                <table className="ui-table w-full">
                                    <thead><tr><th>Staff</th><th>Mobile</th><th>Department</th><th>Phones</th><th>Last scan</th><th className="text-right!">Status</th></tr></thead>
                                    <tbody>
                                        {staffList.length === 0 ? <EmptyRow cols={6} text="No staff yet." /> : staffList.map((s) => (
                                            <tr key={s.id} className={s.active ? '' : 'opacity-60'}>
                                                <td><StaffCell staffId={s.id} name={s.fullName} code={s.employeeCode} sub={s.roleTitle} onOpen={setSelectedStaffId} /></td>
                                                <td className="font-mono text-sm">{s.mobileNumber || '—'}</td>
                                                <td className="text-sm">{s.department}</td>
                                                <td className="text-sm">{s.approvedPhoneCount}{s.pendingPhoneCount > 0 && <span className="text-amber-600"> (+{s.pendingPhoneCount} waiting)</span>}</td>
                                                <td className="text-sm tabular-nums">{formatDateTime(s.lastPunchAt)}</td>
                                                <td className="text-right">
                                                    <button type="button" className={s.active ? 'ui-btn-outline' : 'ui-btn-soft'} onClick={() => handleToggleStaff(s)}>
                                                        {s.active ? 'Active' : 'Inactive'}
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </Panel>
                        <Panel title="Add staff member">
                            <form onSubmit={handleAddStaff} className="p-5 space-y-3">
                                {[
                                    { key: 'employeeCode', label: 'Employee code', placeholder: 'NV-001', required: true },
                                    { key: 'fullName', label: 'Full name', required: true },
                                    { key: 'mobileNumber', label: 'Mobile number', placeholder: '10 digits', required: true, tel: true },
                                    { key: 'department', label: 'Department', placeholder: 'Nursing, Front Desk…' },
                                    { key: 'roleTitle', label: 'Role', placeholder: 'Staff Nurse' },
                                ].map((f) => (
                                    <div key={f.key}>
                                        <label className="text-[13px] font-semibold text-ink mb-1.5 block">{f.label}</label>
                                        <input
                                            className="ui-input"
                                            value={staffForm[f.key]}
                                            placeholder={f.placeholder}
                                            required={f.required}
                                            inputMode={f.tel ? 'numeric' : undefined}
                                            maxLength={f.tel ? 10 : undefined}
                                            onChange={(e) => setStaffForm((p) => ({ ...p, [f.key]: f.tel ? e.target.value.replace(/\D/g, '').slice(0, 10) : e.target.value }))}
                                        />
                                    </div>
                                ))}
                                <button type="submit" className="ui-btn-primary w-full" disabled={savingStaff}><UserPlus className="w-4 h-4" /> {savingStaff ? 'Adding…' : 'Add staff'}</button>
                            </form>
                        </Panel>
                    </div>
                )}

                {tab === 'qr' && (
                    <Panel title="Live reception QR" subtitle="The QR changes automatically. A photo of an old QR stops working after a few seconds.">
                        {qrPanel(300)}
                    </Panel>
                )}

                {tab === 'presence' && (
                    <Panel
                        title="Clinic presence check"
                        subtitle="A scan passes at once on the clinic Wi-Fi (IP list). Otherwise the phone must share its location within the radius."
                    >
                        {!presenceForm ? (
                            <div className="p-6"><AppLoader fullScreen={false} compact label="Loading" /></div>
                        ) : (
                            <form onSubmit={handleSavePresence} className="p-5 space-y-5 max-w-3xl">
                                {!presenceForm.locationConfigured && (
                                    <div className="rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-sm px-4 py-3">
                                        Clinic location isn't set yet. Enter the clinic's latitude and longitude so GPS check-in works.
                                    </div>
                                )}
                                {presenceForm.loopbackIgnored && (
                                    <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-sm px-4 py-3">
                                        The IP list has a loopback address (127.x or ::1). It's ignored in production. Remove it and save.
                                    </div>
                                )}
                                <div>
                                    <label className="text-[13px] font-semibold text-ink mb-1.5 block">Clinic name</label>
                                    <input className="ui-input" value={presenceForm.clinicName} onChange={(e) => setPresenceForm((p) => ({ ...p, clinicName: e.target.value }))} required />
                                </div>
                                <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
                                    <span>Your current IP: <strong className="font-mono text-ink">{presenceForm.detectedClientIp || '—'}</strong></span>
                                    <button type="button" className="ui-btn-soft" onClick={handleAddCurrentIp}>Add my current IP</button>
                                </div>
                                <div>
                                    <label className="text-[13px] font-semibold text-ink mb-1.5 block">Clinic Wi-Fi IP list</label>
                                    <textarea
                                        className="ui-input h-28! py-2 font-mono"
                                        value={presenceForm.allowedIpsText}
                                        onChange={(e) => setPresenceForm((p) => ({ ...p, allowedIpsText: e.target.value }))}
                                        placeholder={'203.0.113.10\n192.168.1.0/24'}
                                    />
                                    <p className="text-xs text-muted mt-1">One per line. IPv4, IPv6 or IPv4 ranges like 192.168.1.0/24. Use the clinic Wi-Fi's public IP. Leave empty to use GPS for everyone.</p>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                                    {[
                                        { key: 'latitude', label: 'Clinic latitude', step: 'any' },
                                        { key: 'longitude', label: 'Clinic longitude', step: 'any' },
                                        { key: 'radiusMeters', label: 'Radius (metres)', min: 10, max: 50000 },
                                    ].map((f) => (
                                        <div key={f.key}>
                                            <label className="text-[13px] font-semibold text-ink mb-1.5 block">{f.label}</label>
                                            <input type="number" className="ui-input" step={f.step} min={f.min} max={f.max} value={presenceForm[f.key]} onChange={(e) => setPresenceForm((p) => ({ ...p, [f.key]: e.target.value }))} required />
                                        </div>
                                    ))}
                                </div>
                                <button type="submit" className="ui-btn-primary" disabled={savingPresence}>{savingPresence ? 'Saving…' : 'Save presence settings'}</button>
                            </form>
                        )}
                    </Panel>
                )}
            </div>

            {selectedStaffId && (
                <StaffDetailDrawer
                    staffId={selectedStaffId}
                    onClose={() => setSelectedStaffId(null)}
                    onChanged={refreshCurrent}
                />
            )}
        </DashboardLayout>
    );
};

export default StaffAttendance;
