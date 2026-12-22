// Full-screen live QR for the reception tablet. Needs a CRM admin login on that tablet.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { attendanceAdminApi, attendanceError, qrSrc } from '../../../services/attendanceApi';

const AttendanceKiosk = () => {
    const [kiosk, setKiosk] = useState(null);
    const [secondsLeft, setSecondsLeft] = useState(null);
    const [error, setError] = useState('');
    const [rotating, setRotating] = useState(false);
    const timerRef = useRef(null);

    const load = useCallback(async () => {
        try {
            const { data } = await attendanceAdminApi.qr(420);
            setKiosk(data.kiosk);
            setError('');
        } catch (err) {
            setError(attendanceError(err).message);
            // Try again shortly so a network blip doesn't leave reception with no QR.
            timerRef.current = setTimeout(load, 3000);
        }
    }, []);

    useEffect(() => { load(); return () => clearTimeout(timerRef.current); }, [load]);

    useEffect(() => {
        if (!kiosk?.rotatesAt) return undefined;
        const rotatesAtMs = new Date(kiosk.rotatesAt).getTime();
        const update = () => setSecondsLeft(Math.max(0, Math.ceil((rotatesAtMs - Date.now()) / 1000)));
        update();
        const tick = setInterval(update, 250);
        clearTimeout(timerRef.current);
        timerRef.current = setTimeout(load, Math.max(250, rotatesAtMs - Date.now() + 80));
        return () => { clearInterval(tick); clearTimeout(timerRef.current); };
    }, [kiosk?.rotatesAt, kiosk?.token, load]);

    const rotate = async () => {
        setRotating(true);
        try {
            const { data } = await attendanceAdminApi.rotateQr(420);
            setKiosk(data.kiosk);
        } catch (err) {
            setError(attendanceError(err).message);
        } finally {
            setRotating(false);
        }
    };

    return (
        <div className="min-h-screen bg-secondary-900 text-white flex flex-col items-center justify-center gap-6 p-6">
            <img src="/images/venus-logo.webp" alt="New Venus Clinic" className="h-16 object-contain bg-white rounded-xl px-4 py-2" />
            <div className="text-center">
                <h1 className="text-2xl md:text-3xl font-bold">Staff check-in</h1>
                <p className="text-primary-300 mt-1">Scan with your phone camera to check in or check out</p>
            </div>
            <div className="bg-white rounded-3xl p-4 shadow-2xl">
                {kiosk ? (
                    <img src={qrSrc(kiosk.qrSvg)} alt="Live staff check-in QR" className="w-[min(78vw,62vh,520px)] h-[min(78vw,62vh,520px)]" />
                ) : (
                    <div className="w-[min(78vw,62vh,520px)] h-[min(78vw,62vh,520px)] flex items-center justify-center text-slate-500">Loading QR…</div>
                )}
            </div>
            <p className="text-lg tabular-nums text-white/80">
                {kiosk ? `New code in ${secondsLeft ?? kiosk.rotateSeconds}s` : ' '}
            </p>
            {error && <p className="text-sm bg-rose-500/20 border border-rose-400/40 rounded-lg px-4 py-2">{error}</p>}
            <div className="flex gap-3">
                <button type="button" onClick={rotate} disabled={rotating} className="ui-btn bg-white/10 hover:bg-white/20 text-white">
                    <RefreshCw className="w-4 h-4" /> {rotating ? 'Changing…' : 'New QR now'}
                </button>
                <Link to="/admin/attendance" className="ui-btn bg-white/10 hover:bg-white/20 text-white">
                    <ArrowLeft className="w-4 h-4" /> Back to attendance
                </Link>
            </div>
        </div>
    );
};

export default AttendanceKiosk;
