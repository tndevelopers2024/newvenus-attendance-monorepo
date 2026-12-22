// Side drawer with one staff member's attendance history, phones and profile.
import { useCallback, useEffect, useState } from 'react';
import { X, Pencil, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import AppLoader from '../../../components/shared/AppLoader';
import { useAuth } from '../../../contexts/AuthContext';
import {
    attendanceAdminApi, attendanceError, formatDateTime, formatMinutes, formatTime,
} from '../../../services/attendanceApi';
import { Chip, EventPill, PasskeyPill, PresencePill, StatusPill } from './AttendancePills';

const StaffDetailDrawer = ({ staffId, onClose, onChanged }) => {
    const [data, setData] = useState(null);
    const [error, setError] = useState('');
    const [view, setView] = useState('daily');
    const [editing, setEditing] = useState(false);
    const [form, setForm] = useState(null);
    const [saving, setSaving] = useState(false);
    const { user } = useAuth();
    const isSuperadmin = user?.role === 'superadmin';
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [deleteText, setDeleteText] = useState('');
    const [deleting, setDeleting] = useState(false);

    const load = useCallback(async () => {
        setError('');
        try {
            const { data: res } = await attendanceAdminApi.staffDetail(staffId);
            setData(res);
            setForm({
                fullName: res.staff.fullName,
                mobileNumber: res.staff.mobileNumber || '',
                department: res.staff.department,
                roleTitle: res.staff.roleTitle || '',
                active: Boolean(res.staff.active),
            });
        } catch (err) {
            setError(attendanceError(err).message);
        }
    }, [staffId]);

    useEffect(() => { setEditing(false); setDeleteOpen(false); setDeleteText(''); load(); }, [load]);

    const deleteStaff = async () => {
        setDeleting(true);
        try {
            const { data: res } = await attendanceAdminApi.deleteStaff(staffId, deleteText);
            toast.success(`${res.deleted.fullName} deleted. ${res.counts.attendanceRecordsKept} attendance records kept.`);
            await onChanged?.();
            onClose();
        } catch (err) {
            toast.error(attendanceError(err).message);
        } finally {
            setDeleting(false);
        }
    };

    const deleteReady = data && deleteText.trim()
        && [data.staff.employeeCode, data.staff.fullName].some((v) => v.trim().toLowerCase() === deleteText.replace(/\s+/g, ' ').trim().toLowerCase());

    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    const save = async (e) => {
        e.preventDefault();
        setSaving(true);
        try {
            await attendanceAdminApi.updateStaff(staffId, form);
            toast.success('Saved');
            setEditing(false);
            await load();
            await onChanged?.();
        } catch (err) {
            toast.error(attendanceError(err).message);
        } finally {
            setSaving(false);
        }
    };

    const deviceAction = async (id, action) => {
        try {
            const { data } = await attendanceAdminApi.deviceAction(id, action);
            toast.success(action === 'approve' && data.replacedPhones?.length
                ? `Phone approved. Old phone ${data.replacedPhones.join(', ')} revoked.`
                : 'Saved');
            await load();
            await onChanged?.();
        } catch (err) {
            toast.error(attendanceError(err).message);
        }
    };

    return (
        <div className="fixed inset-0 z-50 bg-slate-900/30 flex justify-end" onClick={onClose} role="presentation">
            <aside
                className="w-full max-w-2xl h-full bg-white shadow-2xl flex flex-col"
                role="dialog"
                aria-modal="true"
                aria-label="Staff attendance details"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-line">
                    {data ? (
                        <div>
                            <div className="flex flex-wrap items-center gap-2">
                                <h2 className="text-lg font-bold text-ink">{data.staff.fullName}</h2>
                                {data.staff.active ? <Chip tone="green">Active</Chip> : <Chip>Inactive</Chip>}
                                {data.summary.currentlyIn && <Chip tone="teal">Checked in now</Chip>}
                            </div>
                            <p className="text-sm text-muted mt-1 font-mono">
                                {data.staff.employeeCode} · {data.staff.department}{data.staff.roleTitle ? ` · ${data.staff.roleTitle}` : ''} · {data.staff.mobileNumber || 'no mobile'}
                            </p>
                        </div>
                    ) : <span className="text-sm text-muted">Staff details</span>}
                    <button type="button" className="ui-icon-btn" onClick={onClose} aria-label="Close"><X className="w-5 h-5" /></button>
                </div>

                <div className="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-6">
                    {error && <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-sm px-4 py-3">{error}</div>}
                    {!data && !error && <AppLoader fullScreen={false} compact label="Loading" />}
                    {data && (
                        <>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                {[
                                    { label: 'Days present', value: data.summary.daysPresent },
                                    { label: 'Total hours', value: formatMinutes(data.summary.totalWorkedMinutes) },
                                    { label: 'GPS checks', value: data.summary.geoRadiusCount },
                                    { label: 'Last scan', value: formatDateTime(data.summary.lastPunchAt) },
                                ].map((s) => (
                                    <div key={s.label} className="rounded-xl border border-line p-3">
                                        <p className="label-caps">{s.label}</p>
                                        <p className="text-sm font-bold text-ink mt-1 tabular-nums">{s.value}</p>
                                    </div>
                                ))}
                            </div>

                            <section>
                                <div className="flex items-center justify-between mb-2">
                                    <h3 className="text-sm font-bold text-ink">Profile</h3>
                                    {!editing && <button type="button" className="ui-btn-soft" onClick={() => setEditing(true)}><Pencil className="w-4 h-4" /> Edit</button>}
                                </div>
                                {editing && form && (
                                    <form onSubmit={save} className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-line p-4">
                                        {[
                                            { key: 'fullName', label: 'Full name' },
                                            { key: 'mobileNumber', label: 'Mobile number', tel: true },
                                            { key: 'department', label: 'Department' },
                                            { key: 'roleTitle', label: 'Role' },
                                        ].map((f) => (
                                            <div key={f.key}>
                                                <label className="text-[13px] font-semibold text-ink mb-1 block">{f.label}</label>
                                                <input
                                                    className="ui-input"
                                                    value={form[f.key]}
                                                    inputMode={f.tel ? 'numeric' : undefined}
                                                    onChange={(e) => setForm((p) => ({ ...p, [f.key]: f.tel ? e.target.value.replace(/\D/g, '').slice(0, 10) : e.target.value }))}
                                                />
                                            </div>
                                        ))}
                                        <label className="flex items-center gap-2 text-sm text-ink sm:col-span-2">
                                            <input type="checkbox" checked={form.active} onChange={(e) => setForm((p) => ({ ...p, active: e.target.checked }))} />
                                            Active (inactive staff can't check in)
                                        </label>
                                        <div className="flex gap-2 sm:col-span-2">
                                            <button type="submit" className="ui-btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
                                            <button type="button" className="ui-btn-outline" onClick={() => setEditing(false)}>Cancel</button>
                                        </div>
                                    </form>
                                )}
                            </section>

                            <section>
                                <h3 className="text-sm font-bold text-ink mb-2">Phones</h3>
                                <div className="rounded-xl border border-line divide-y divide-line">
                                    {data.devices.length === 0 ? (
                                        <p className="text-sm text-muted p-4">No phones linked.</p>
                                    ) : data.devices.map((d) => (
                                        <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                                            <div>
                                                <p className="text-sm font-semibold text-ink">{d.deviceLabel} <span className="font-mono text-muted">{d.pairingCode}</span></p>
                                                <p className="text-xs text-muted">Requested {formatDateTime(d.createdAt)}{d.reviewedByName ? ` · reviewed by ${d.reviewedByName}` : ''}</p>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <StatusPill status={d.status} />
                                                <PasskeyPill device={d} />
                                                {d.status !== 'approved' && <button type="button" className="ui-btn-soft" onClick={() => deviceAction(d.id, 'approve')}>{d.replacesPhone ? 'Approve & replace' : 'Approve'}</button>}
                                                {d.status === 'approved' && !d.passkeyExempt && !d.passkeyEnrolled && <button type="button" className="ui-btn-warn" onClick={() => deviceAction(d.id, 'allow-no-passkey')}>Allow without passkey</button>}
                                                {d.status === 'approved' && d.passkeyEnrolled && <button type="button" className="ui-btn-outline" onClick={() => deviceAction(d.id, 'reset-passkey')}>Reset passkey</button>}
                                                {d.status !== 'revoked' && <button type="button" className="ui-btn-outline" onClick={() => deviceAction(d.id, 'revoke')}>Revoke</button>}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </section>

                            <section>
                                <div className="flex items-center justify-between mb-2">
                                    <h3 className="text-sm font-bold text-ink">History</h3>
                                    <div className="inline-flex p-1 bg-slate-100 rounded-lg">
                                        {[{ v: 'daily', l: 'By day' }, { v: 'raw', l: 'All scans' }].map((o) => (
                                            <button key={o.v} type="button" onClick={() => setView(o.v)} className={`h-7 px-3 rounded-md text-xs font-semibold ${view === o.v ? 'bg-white text-ink shadow-sm' : 'text-muted'}`}>{o.l}</button>
                                        ))}
                                    </div>
                                </div>
                                <div className="rounded-xl border border-line overflow-x-auto">
                                    <table className="ui-table w-full">
                                        {view === 'daily' ? (
                                            <>
                                                <thead><tr><th>Date</th><th>First in</th><th>Last out</th><th>Scans</th><th>Hours</th></tr></thead>
                                                <tbody>
                                                    {data.daily.length === 0 ? (
                                                        <tr><td colSpan={5} className="text-center text-sm text-muted py-8!">No attendance yet.</td></tr>
                                                    ) : data.daily.map((d) => (
                                                        <tr key={d.date}>
                                                            <td className="tabular-nums text-sm">{d.date}</td>
                                                            <td className="tabular-nums text-sm">{formatTime(d.firstIn)}</td>
                                                            <td className="tabular-nums text-sm">{formatTime(d.lastOut)}</td>
                                                            <td className="text-sm">{d.punchCount}</td>
                                                            <td className="tabular-nums text-sm font-semibold">{formatMinutes(d.workedMinutes)}</td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </>
                                        ) : (
                                            <>
                                                <thead><tr><th>Date</th><th>Time</th><th>Event</th><th>Presence</th><th>Phone</th></tr></thead>
                                                <tbody>
                                                    {data.logs.length === 0 ? (
                                                        <tr><td colSpan={5} className="text-center text-sm text-muted py-8!">No scans yet.</td></tr>
                                                    ) : data.logs.map((l) => (
                                                        <tr key={l.id}>
                                                            <td className="tabular-nums text-sm">{l.localDate}</td>
                                                            <td className="tabular-nums text-sm">{formatTime(l.recordedAt)}</td>
                                                            <td><EventPill eventType={l.eventType} /></td>
                                                            <td><PresencePill method={l.presenceMethod} distanceMeters={l.distanceMeters} /></td>
                                                            <td className="text-sm">{l.deviceLabel}</td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </>
                                        )}
                                    </table>
                                </div>
                            </section>

                            {isSuperadmin && (
                                <section className="rounded-xl border border-rose-200 p-4">
                                    <h3 className="text-sm font-bold text-rose-700">Delete permanently</h3>
                                    <p className="text-sm text-muted mt-1">
                                        Removes {data.staff.fullName}, their phones and passkey. They can't check in any more. Their {data.summary.totalCheckIns + data.summary.totalCheckOuts} attendance records stay in reports, marked "(deleted)". This can't be undone.
                                    </p>
                                    {!deleteOpen ? (
                                        <button type="button" className="ui-btn-outline text-rose-700! border-rose-200! mt-3" onClick={() => setDeleteOpen(true)}>
                                            <Trash2 className="w-4 h-4" /> Delete staff
                                        </button>
                                    ) : (
                                        <div className="mt-3 space-y-2">
                                            <label className="text-[13px] font-semibold text-ink block">Type <span className="font-mono">{data.staff.employeeCode}</span> to confirm</label>
                                            <input className="ui-input" value={deleteText} onChange={(e) => setDeleteText(e.target.value)} autoComplete="off" />
                                            <div className="flex gap-2">
                                                <button type="button" className="ui-btn bg-rose-600 text-white hover:bg-rose-700" disabled={!deleteReady || deleting} onClick={deleteStaff}>
                                                    <Trash2 className="w-4 h-4" /> {deleting ? 'Deleting…' : 'Delete permanently'}
                                                </button>
                                                <button type="button" className="ui-btn-outline" onClick={() => { setDeleteOpen(false); setDeleteText(''); }}>Cancel</button>
                                            </div>
                                        </div>
                                    )}
                                </section>
                            )}
                        </>
                    )}
                </div>
            </aside>
        </div>
    );
};

export default StaffDetailDrawer;
