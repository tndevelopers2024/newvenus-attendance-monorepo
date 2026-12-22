// Public staff page opened by scanning the reception QR (/scan?t=...). No CRM login.
// First visit: register this phone (admin approves). After approval each scan records
// check in / check out automatically. The phone's device token stays in this browser.
import { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
    browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startAuthentication, startRegistration,
} from '@simplewebauthn/browser';
import { CheckCircle2, Clock, Camera, Wifi, MapPin, Fingerprint } from 'lucide-react';
import {
    attendanceError, attendanceScanApi, deviceTokenStore, formatTime,
} from '../../services/attendanceApi';
import { Chip, PresencePill } from '../admin/attendance/AttendancePills';

function detectDeviceLabel() {
    const ua = navigator.userAgent || '';
    let os = 'Phone';
    if (/iPhone/i.test(ua)) os = 'iPhone';
    else if (/iPad/i.test(ua)) os = 'iPad';
    else if (/Android/i.test(ua)) os = 'Android phone';
    else if (/Mac/i.test(ua)) os = 'Mac browser';
    else if (/Windows/i.test(ua)) os = 'Windows browser';
    let browser = 'Browser';
    if (/Edg/i.test(ua)) browser = 'Edge';
    else if (/Chrome|CriOS/i.test(ua)) browser = 'Chrome';
    else if (/Safari/i.test(ua)) browser = 'Safari';
    else if (/Firefox/i.test(ua)) browser = 'Firefox';
    return `${os} · ${browser}`;
}

function extractQrToken(raw) {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return '';
    if (trimmed.includes('://') || trimmed.includes('?')) {
        try {
            const t = new URL(trimmed, window.location.origin).searchParams.get('t');
            if (t) return t.trim();
        } catch {
            return '';
        }
    }
    return trimmed.startsWith('nv_') ? trimmed : '';
}

// Read ?t= once and remove it from the address bar so a reload or shared link can't reuse it.
function readAndClearUrlToken() {
    const url = new URL(window.location.href);
    const raw = url.searchParams.get('t');
    if (raw !== null) {
        url.searchParams.delete('t');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }
    return extractQrToken(raw);
}

function requestBrowserLocation() {
    return new Promise((resolve, reject) => {
        if (!navigator.geolocation) {
            reject(new Error('This browser has no location access. Connect to the clinic Wi-Fi to check in.'));
            return;
        }
        navigator.geolocation.getCurrentPosition(
            (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracyMeters: pos.coords.accuracy }),
            () => reject(new Error('Location permission is needed when you are not on the clinic Wi-Fi. Allow location and scan again.')),
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
        );
    });
}

function passkeyErrorMessage(err) {
    if (err?.name === 'NotAllowedError') return 'Fingerprint / face check was cancelled or timed out. Scan the QR again.';
    if (err?.name === 'InvalidStateError') return 'This phone already has a passkey for attendance.';
    return err?.message || 'Fingerprint / face check failed.';
}

const Card = ({ children, className = '' }) => (
    <section className={`bg-white rounded-2xl border border-line shadow-sm p-6 ${className}`}>{children}</section>
);

const Field = ({ label, hint, children }) => (
    <div>
        <label className="text-[13px] font-semibold text-ink mb-1.5 block">{label}</label>
        {children}
        {hint && <p className="text-xs text-muted mt-1">{hint}</p>}
    </div>
);

const Notice = ({ tone = 'red', children }) => (
    <div className={`rounded-xl border text-sm px-4 py-3 ${tone === 'red' ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`} role="alert">
        {children}
    </div>
);

const StaffScan = () => {
    const isSecure = typeof window !== 'undefined' && (window.location.protocol === 'https:' || window.location.hostname === 'localhost');
    const startedRef = useRef(false);

    const [clock, setClock] = useState(() => new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }));
    const [status, setStatus] = useState(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [registerAgain, setRegisterAgain] = useState(false);
    const [regForm, setRegForm] = useState(() => ({
        employeeCode: '', fullName: '', mobileNumber: '', department: '', deviceLabel: detectDeviceLabel(),
    }));
    const [regError, setRegError] = useState('');
    const [registering, setRegistering] = useState(false);
    const [scanResult, setScanResult] = useState(null);
    const [cameraOpen, setCameraOpen] = useState(false);

    const videoRef = useRef(null);
    const canvasRef = useRef(null);
    const streamRef = useRef(null);
    const rafRef = useRef(null);

    useEffect(() => {
        const t = setInterval(() => setClock(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })), 15000);
        return () => clearInterval(t);
    }, []);

    const stopCamera = useCallback(() => {
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
        }
        setCameraOpen(false);
    }, []);

    useEffect(() => () => stopCamera(), [stopCamera]);

    // One scan: live QR check, then (if this phone has a passkey) the fingerprint / face prompt,
    // then location if the phone isn't on the clinic Wi-Fi.
    const recordScan = useCallback(async (qrToken, current) => {
        if (!qrToken) {
            setScanResult({ kind: 'expired' });
            return;
        }
        if (current?.passkey?.blocked) {
            setScanResult({ kind: 'error', message: 'Set up fingerprint / face lock below first, then scan the QR again.' });
            return;
        }
        setScanResult({ kind: 'recording' });
        try {
            const presence = current?.presence;
            let body = { qrToken };
            if (current?.passkey?.needed) {
                const { data: started } = await attendanceScanApi.checkinStart({ qrToken });
                let coords = {};
                if (presence && !presence.onClinicIp) coords = await requestBrowserLocation();
                if (started.passkeyRequired) {
                    let assertion;
                    try {
                        assertion = await startAuthentication({ optionsJSON: started.options });
                    } catch (err) {
                        throw new Error(passkeyErrorMessage(err));
                    }
                    body = { passkey: assertion, ...coords };
                } else {
                    body = { qrToken, ...coords };
                }
                const res = await attendanceScanApi.checkin(body);
                setScanResult({ kind: 'success', recorded: res.data.recorded, staff: res.data.staff });
                setStatus((prev) => (prev ? { ...prev, today: res.data.today } : prev));
                return;
            }

            let coords = {};
            if (presence && !presence.onClinicIp) coords = await requestBrowserLocation();
            let res;
            try {
                res = await attendanceScanApi.checkin({ ...body, ...coords });
            } catch (err) {
                const e = attendanceError(err);
                if (e.code === 'LOCATION_REQUIRED' && coords.latitude === undefined) {
                    coords = await requestBrowserLocation();
                    res = await attendanceScanApi.checkin({ ...body, ...coords });
                } else {
                    throw err;
                }
            }
            setScanResult({ kind: 'success', recorded: res.data.recorded, staff: res.data.staff });
            setStatus((prev) => (prev ? { ...prev, today: res.data.today } : prev));
        } catch (err) {
            const e = err instanceof Error && !err.response ? { message: err.message } : attendanceError(err);
            if (e.code === 'QR_INVALID_OR_EXPIRED' || e.code === 'LIVE_QR_REQUIRED') {
                setScanResult({ kind: 'expired' });
                return;
            }
            if (e.code === 'PASSKEY_SETUP_REQUIRED') {
                refreshStatus().catch(() => {});
            }
            setScanResult({ kind: 'error', message: e.message });
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Passkey set-up on this phone (fingerprint / face / screen lock).
    const [passkeyBusy, setPasskeyBusy] = useState(false);
    const [passkeyError, setPasskeyError] = useState('');
    const [passkeySupported, setPasskeySupported] = useState(null);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            const ok = browserSupportsWebAuthn() && await platformAuthenticatorIsAvailable().catch(() => false);
            if (!cancelled) setPasskeySupported(Boolean(ok));
        })();
        return () => { cancelled = true; };
    }, []);

    const setUpPasskey = async () => {
        setPasskeyError('');
        setPasskeyBusy(true);
        try {
            const { data } = await attendanceScanApi.passkeyOptions();
            let created;
            try {
                created = await startRegistration({ optionsJSON: data.options });
            } catch (err) {
                throw new Error(passkeyErrorMessage(err));
            }
            const { data: next } = await attendanceScanApi.passkeyVerify(created);
            setStatus(next);
            setScanResult(null);
        } catch (err) {
            const e = err instanceof Error && !err.response ? { message: err.message } : attendanceError(err);
            setPasskeyError(e.message);
        } finally {
            setPasskeyBusy(false);
        }
    };

    const askPasskeyHelp = async () => {
        setPasskeyError('');
        setPasskeyBusy(true);
        try {
            const { data } = await attendanceScanApi.passkeyHelp();
            setStatus(data);
        } catch (err) {
            setPasskeyError(attendanceError(err).message);
        } finally {
            setPasskeyBusy(false);
        }
    };

    const refreshStatus = useCallback(async () => {
        const { data } = await attendanceScanApi.status();
        setStatus(data);
        if (data.state === 'approved') setRegisterAgain(false);
        return data;
    }, []);

    useEffect(() => {
        if (startedRef.current) return;
        startedRef.current = true;
        const urlToken = readAndClearUrlToken();
        (async () => {
            try {
                const data = await refreshStatus();
                if (data.state === 'approved' && urlToken) await recordScan(urlToken, data);
            } catch (err) {
                setLoadError(attendanceError(err).message);
            } finally {
                setLoading(false);
            }
        })();
    }, [refreshStatus, recordScan]);

    // While waiting for approval, check every 5 seconds.
    useEffect(() => {
        if (status?.state !== 'pending') return undefined;
        const poll = setInterval(() => refreshStatus().catch(() => {}), 5000);
        return () => clearInterval(poll);
    }, [status?.state, refreshStatus]);

    const startCamera = async () => {
        if (!isSecure || !navigator.mediaDevices?.getUserMedia) return;
        setScanResult(null);
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
            streamRef.current = stream;
            setCameraOpen(true);
            requestAnimationFrame(() => {
                const video = videoRef.current;
                if (!video) return;
                video.srcObject = stream;
                video.play().catch(() => {});
                const detector = typeof window.BarcodeDetector === 'function'
                    ? new window.BarcodeDetector({ formats: ['qr_code'] })
                    : null;
                const scanFrame = async () => {
                    if (!streamRef.current || !videoRef.current) return;
                    const v = videoRef.current;
                    if (v.readyState >= 2) {
                        try {
                            let found = '';
                            if (detector) {
                                const codes = await detector.detect(v);
                                if (codes.length > 0 && codes[0].rawValue) found = extractQrToken(codes[0].rawValue);
                            } else if (canvasRef.current && v.videoWidth > 0) {
                                const canvas = canvasRef.current;
                                canvas.width = v.videoWidth;
                                canvas.height = v.videoHeight;
                                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                                ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
                                const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
                                const decoded = jsQR(img.data, img.width, img.height);
                                if (decoded?.data) found = extractQrToken(decoded.data);
                            }
                            if (found) {
                                stopCamera();
                                await recordScan(found, status);
                                return;
                            }
                        } catch {
                            // keep scanning
                        }
                    }
                    rafRef.current = requestAnimationFrame(scanFrame);
                };
                rafRef.current = requestAnimationFrame(scanFrame);
            });
        } catch {
            setScanResult({ kind: 'error', message: 'Camera permission was blocked. Use your phone camera app to scan the QR.' });
        }
    };

    const handleRegister = async (e) => {
        e.preventDefault();
        setRegError('');
        const mobile = regForm.mobileNumber.replace(/[\s-]/g, '');
        if (!/^[6-9]\d{9}$/.test(mobile)) {
            setRegError('Enter a valid 10-digit mobile number (starting with 6, 7, 8 or 9).');
            return;
        }
        setRegistering(true);
        try {
            const { data } = await attendanceScanApi.register({ ...regForm, mobileNumber: mobile });
            if (data.deviceToken) deviceTokenStore.set(data.deviceToken);
            delete data.deviceToken;
            setStatus(data);
            setRegisterAgain(false);
            setScanResult(null);
        } catch (err) {
            setRegError(attendanceError(err).message);
        } finally {
            setRegistering(false);
        }
    };

    const state = registerAgain ? 'unregistered' : status?.state;
    const busy = loading || scanResult?.kind === 'recording';
    const showMain = !busy && scanResult?.kind !== 'success';

    return (
        <div className="min-h-screen bg-slate-50 px-4 py-6">
            <main className="max-w-md mx-auto space-y-4">
                <header className="flex items-center justify-between">
                    <img src="/images/venus-logo.webp" alt="New Venus Clinic" className="h-10 object-contain" />
                    <span className="inline-flex items-center gap-1.5 text-sm text-muted tabular-nums"><Clock className="w-4 h-4" />{clock}</span>
                </header>

                {busy && (
                    <Card><p className="text-sm text-muted">{scanResult?.kind === 'recording' ? 'Recording attendance…' : 'Checking this phone…'}</p></Card>
                )}

                {!loading && loadError && !status && (
                    <Card><Notice>{loadError}</Notice></Card>
                )}

                {!busy && state === 'approved' && scanResult?.kind === 'expired' && (
                    <Card className="text-center">
                        <h1 className="text-lg font-bold text-ink">This QR has expired</h1>
                        <p className="text-sm text-muted mt-1">Scan the QR on the reception screen again.</p>
                        <button type="button" className="ui-btn-outline mt-4" onClick={() => setScanResult(null)}>OK</button>
                    </Card>
                )}

                {!busy && scanResult?.kind === 'success' && (
                    <Card className="text-center">
                        <CheckCircle2 className="w-14 h-14 text-emerald-500 mx-auto" />
                        <div className="mt-3"><Chip tone={scanResult.recorded.eventType === 'check_in' ? 'green' : 'blue'}>{scanResult.recorded.eventType === 'check_in' ? 'Checked in' : 'Checked out'}</Chip></div>
                        <h1 className="text-xl font-bold text-ink mt-3">{scanResult.staff?.fullName || status?.staff?.fullName}</h1>
                        <p className="text-3xl font-bold text-secondary-900 tabular-nums mt-1">{formatTime(scanResult.recorded.recordedAt)}</p>
                        <div className="mt-3"><PresencePill method={scanResult.recorded.presenceMethod} distanceMeters={scanResult.recorded.distanceMeters} /></div>
                        <p className="text-xs text-muted mt-4">Scan the live QR again for your next check in or check out.</p>
                        <button type="button" className="ui-btn-outline mt-4" onClick={() => setScanResult(null)}>Done</button>
                    </Card>
                )}

                {showMain && state === 'unregistered' && (
                    <Card>
                        <h1 className="text-lg font-bold text-ink">Register this phone</h1>
                        <p className="text-sm text-muted mt-1">Do this once. The admin approves your phone, then you can check in by scanning the reception QR.</p>
                        <form onSubmit={handleRegister} className="space-y-3 mt-5">
                            <Field label="Employee code">
                                <input className="ui-input h-11!" value={regForm.employeeCode} onChange={(e) => setRegForm((p) => ({ ...p, employeeCode: e.target.value }))} placeholder="NV-001" required autoComplete="off" />
                            </Field>
                            <Field label="Full name">
                                <input className="ui-input h-11!" value={regForm.fullName} onChange={(e) => setRegForm((p) => ({ ...p, fullName: e.target.value }))} required autoComplete="name" />
                            </Field>
                            <Field label="Mobile number" hint="10-digit mobile number.">
                                <input className="ui-input h-11!" type="tel" inputMode="numeric" maxLength={10} value={regForm.mobileNumber} onChange={(e) => setRegForm((p) => ({ ...p, mobileNumber: e.target.value.replace(/\D/g, '').slice(0, 10) }))} placeholder="9876543210" required autoComplete="tel-national" />
                            </Field>
                            <Field label="Department">
                                <input className="ui-input h-11!" value={regForm.department} onChange={(e) => setRegForm((p) => ({ ...p, department: e.target.value }))} placeholder="Nursing, Front Desk…" />
                            </Field>
                            <Field label="Phone name" hint="Helps the admin recognise your phone.">
                                <input className="ui-input h-11!" value={regForm.deviceLabel} onChange={(e) => setRegForm((p) => ({ ...p, deviceLabel: e.target.value }))} required />
                            </Field>
                            {regError && <Notice>{regError}</Notice>}
                            <button type="submit" className="ui-btn-primary w-full h-11!" disabled={registering}>{registering ? 'Sending…' : 'Request approval'}</button>
                        </form>
                    </Card>
                )}

                {showMain && state === 'pending' && status?.device && (
                    <Card>
                        <Chip tone="amber">Waiting for approval</Chip>
                        <h1 className="text-lg font-bold text-ink mt-3">Phone sent for approval</h1>
                        <p className="text-sm text-muted mt-1">Show this code to the admin so they approve the right phone.</p>
                        <div className="rounded-xl bg-secondary-900 text-white text-center py-4 mt-4">
                            <p className="text-xs uppercase tracking-wider text-white/60">Pairing code</p>
                            <p className="text-3xl font-bold font-mono mt-1">{status.device.pairingCode}</p>
                        </div>
                        <dl className="grid grid-cols-2 gap-3 text-sm mt-4">
                            <div><dt className="text-muted">Name</dt><dd className="font-semibold text-ink">{status.device.requestedName}</dd></div>
                            <div><dt className="text-muted">Employee code</dt><dd className="font-semibold text-ink font-mono">{status.device.requestedCode}</dd></div>
                            <div><dt className="text-muted">Mobile</dt><dd className="font-semibold text-ink font-mono">{status.device.requestedMobile || '—'}</dd></div>
                            <div><dt className="text-muted">Phone</dt><dd className="font-semibold text-ink">{status.device.deviceLabel}</dd></div>
                        </dl>
                        <button type="button" className="ui-btn-outline w-full mt-5" onClick={() => refreshStatus().catch(() => {})}>Check approval now</button>
                        <p className="text-xs text-muted text-center mt-2">Checks by itself every 5 seconds.</p>
                    </Card>
                )}

                {showMain && state === 'approved' && scanResult?.kind !== 'expired' && status?.staff && (
                    <Card>
                        <div className="flex items-center justify-between">
                            <Chip tone="green">Phone approved</Chip>
                            <span className="font-mono text-xs text-muted">{status.device.pairingCode}</span>
                        </div>
                        <h1 className="text-lg font-bold text-ink mt-3">{status.staff.fullName}</h1>
                        <p className="text-sm text-muted">{status.staff.employeeCode} · {status.staff.department}</p>
                        <p className="text-sm text-ink mt-3">Scan the live QR at reception. The first scan checks you in, the next scan checks you out.</p>

                        <div className={`flex items-start gap-2 rounded-xl px-3 py-2.5 mt-4 text-sm ${status.presence?.onClinicIp ? 'bg-primary-50 text-primary-800' : 'bg-slate-100 text-muted'}`}>
                            {status.presence?.onClinicIp ? <Wifi className="w-4 h-4 mt-0.5" /> : <MapPin className="w-4 h-4 mt-0.5" />}
                            <span>
                                {status.presence?.onClinicIp
                                    ? `On the ${status.presence.clinicName} Wi-Fi.`
                                    : `Not on the clinic Wi-Fi. Your location must be within ${status.presence?.radiusMeters} m of ${status.presence?.clinicName} when you scan.`}
                            </span>
                        </div>

                        {status.passkey && status.passkey.mode !== 'off' && !status.passkey.exempt && !status.passkey.enrolled && (
                            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 mt-4">
                                <div className="flex items-start gap-2 text-sm text-amber-900">
                                    <Fingerprint className="w-5 h-5 shrink-0" />
                                    <div>
                                        <p className="font-semibold">Set up fingerprint / face lock</p>
                                        <p className="mt-1">
                                            {status.passkey.mode === 'required'
                                                ? 'Needed once on this phone before you can check in. Your fingerprint or face never leaves the phone.'
                                                : 'Recommended. After set-up, every check-in asks for your fingerprint or face.'}
                                        </p>
                                    </div>
                                </div>
                                {passkeySupported === false ? (
                                    status.passkey.helpRequested ? (
                                        <p className="text-sm text-amber-900 mt-3">Request sent. The admin can allow this phone to check in without fingerprint.</p>
                                    ) : (
                                        <>
                                            <p className="text-sm text-amber-900 mt-3">This phone has no fingerprint, face or screen lock that the browser can use. Turn on a screen lock in phone settings and reload, or ask the admin.</p>
                                            <button type="button" className="ui-btn-outline w-full mt-3" disabled={passkeyBusy} onClick={askPasskeyHelp}>Ask admin to allow this phone</button>
                                        </>
                                    )
                                ) : (
                                    <button type="button" className="ui-btn-primary w-full h-11! mt-3" disabled={passkeyBusy || passkeySupported === null} onClick={setUpPasskey}>
                                        <Fingerprint className="w-4 h-4" /> {passkeyBusy ? 'Setting up…' : 'Set up now'}
                                    </button>
                                )}
                                {passkeyError && <div className="mt-3"><Notice>{passkeyError}</Notice></div>}
                            </div>
                        )}

                        {status.passkey?.enrolled && !status.passkey.exempt && (
                            <p className="flex items-center gap-1.5 text-xs text-muted mt-3"><Fingerprint className="w-4 h-4" /> Fingerprint / face lock is on for check-in.</p>
                        )}

                        {scanResult?.kind === 'error' && <div className="mt-4"><Notice>{scanResult.message}</Notice></div>}

                        {isSecure && (!cameraOpen ? (
                            <button type="button" className="ui-btn-primary w-full h-11! mt-4" onClick={startCamera}><Camera className="w-4 h-4" /> Scan QR with camera</button>
                        ) : (
                            <div className="mt-4 space-y-2">
                                <video ref={videoRef} playsInline muted className="w-full rounded-xl bg-black aspect-square object-cover" />
                                <canvas ref={canvasRef} className="hidden" />
                                <button type="button" className="ui-btn-outline w-full" onClick={stopCamera}>Close camera</button>
                            </div>
                        ))}

                        <div className="mt-6">
                            <h2 className="text-sm font-bold text-ink mb-2">Today</h2>
                            <ul className="divide-y divide-line rounded-xl border border-line">
                                {(status.today?.events ?? []).length === 0 ? (
                                    <li className="text-sm text-muted p-3">No scans yet today.</li>
                                ) : [...status.today.events].reverse().map((ev) => (
                                    <li key={ev.id} className="flex items-center justify-between p-3 text-sm">
                                        <span className="flex items-center gap-2">
                                            {ev.eventType === 'check_in' ? 'Checked in' : 'Checked out'}
                                            <PresencePill method={ev.presenceMethod} distanceMeters={ev.distanceMeters} />
                                        </span>
                                        <span className="tabular-nums font-semibold">{formatTime(ev.recordedAt)}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </Card>
                )}

                {showMain && (state === 'revoked' || state === 'inactive') && (
                    <Card>
                        <Chip tone="red">{state === 'inactive' ? 'Profile inactive' : 'Phone revoked'}</Chip>
                        <h1 className="text-lg font-bold text-ink mt-3">This phone can't check in</h1>
                        <p className="text-sm text-muted mt-1">
                            {state === 'inactive'
                                ? 'Your staff profile is marked inactive. Please contact the admin.'
                                : 'The admin removed access for this phone. Contact the front desk, or register again.'}
                        </p>
                        {state === 'revoked' && (
                            <button type="button" className="ui-btn-primary w-full mt-4" onClick={() => setRegisterAgain(true)}>Register again</button>
                        )}
                    </Card>
                )}
            </main>
        </div>
    );
};

export default StaffScan;
