// Small status chips for the attendance screens, using the CRM's ui-chip style.
const tones = {
    green: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    amber: 'bg-amber-50 text-amber-700 border-amber-200',
    red: 'bg-rose-50 text-rose-700 border-rose-200',
    blue: 'bg-sky-50 text-sky-700 border-sky-200',
    gray: 'bg-slate-50 text-muted border-line',
    teal: 'bg-primary-50 text-primary-700 border-primary-200',
};

export const Chip = ({ tone = 'gray', children }) => (
    <span className={`ui-chip ${tones[tone] || tones.gray}`}>{children}</span>
);

export const StatusPill = ({ status }) => {
    if (status === 'approved') return <Chip tone="green">Approved</Chip>;
    if (status === 'pending') return <Chip tone="amber">Pending</Chip>;
    if (status === 'revoked') return <Chip tone="red">Revoked</Chip>;
    return <Chip>{status}</Chip>;
};

export const EventPill = ({ eventType }) =>
    eventType === 'check_in' ? <Chip tone="green">Check in</Chip> : <Chip tone="blue">Check out</Chip>;

export const PresencePill = ({ method, distanceMeters }) => {
    if (method === 'clinic_ip') return <Chip tone="teal">Clinic Wi-Fi</Chip>;
    const suffix = typeof distanceMeters === 'number' ? ` (${distanceMeters} m)` : '';
    return <Chip tone="blue">GPS{suffix}</Chip>;
};

export const PasskeyPill = ({ device }) => {
    if (device.status !== 'approved') return null;
    if (device.passkeyExempt) return <Chip tone="amber">No passkey (allowed)</Chip>;
    if (device.passkeyEnrolled) return <Chip tone="green">Passkey on</Chip>;
    if (device.passkeyHelpRequested) return <Chip tone="red">Asks: no fingerprint</Chip>;
    return <Chip>Passkey not set up</Chip>;
};

export const ReplacesNote = ({ device }) => (
    device.status === 'pending' && device.replacesPhone ? (
        <span className="block text-xs font-semibold text-amber-700 mt-0.5">
            Replaces active phone {device.replacesPhone.pairingCode} ({device.replacesPhone.deviceLabel})
        </span>
    ) : null
);
