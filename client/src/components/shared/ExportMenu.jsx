import { useState, useRef, useEffect } from 'react';
import { Download, FileSpreadsheet, FileText, FileType2, ChevronDown, Loader2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { exporters } from '../../utils/exportData';

const OPTIONS = [
    { key: 'excel', label: 'Excel (.xlsx)', icon: FileSpreadsheet },
    { key: 'pdf', label: 'PDF (.pdf)', icon: FileText },
    { key: 'text', label: 'Text (.txt)', icon: FileType2 }
];

/**
 * Drop-in export dropdown.
 *  - title:    heading printed in the PDF / text file
 *  - filename: base name of the downloaded file (date is appended)
 *  - columns:  array of header labels
 *  - getRows:  () => array of row arrays (may be async), evaluated when the user exports,
 *              so it always reflects the currently filtered data
 */
const ExportMenu = ({ title, filename, columns, getRows, disabled = false, className = '' }) => {
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const ref = useRef(null);

    useEffect(() => {
        if (!open) return;
        const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close);
    }, [open]);

    const run = async (key) => {
        setOpen(false);
        setBusy(true);
        try {
            const rows = await getRows();
            if (!rows.length) {
                toast.error('Nothing to export');
                return;
            }
            await exporters[key]({ title, filename, columns, rows });
            toast.success(`Exported ${rows.length} record${rows.length === 1 ? '' : 's'}`);
        } catch (err) {
            console.error(err);
            toast.error('Export failed. Please try again.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div ref={ref} className={`relative inline-block ${className}`}>
            <button
                type="button"
                disabled={disabled || busy}
                onClick={() => setOpen((o) => !o)}
                className="ui-btn-outline !h-10 !px-3.5 !text-sm"
                aria-haspopup="menu"
                aria-expanded={open}
            >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                Export
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>
            {open && (
                <div role="menu" className="absolute right-0 mt-2 w-48 z-30 bg-white border border-line rounded-xl shadow-lg p-1.5">
                    {OPTIONS.map((opt) => {
                        const Icon = opt.icon;
                        return (
                            <button
                                key={opt.key}
                                type="button"
                                role="menuitem"
                                onClick={() => run(opt.key)}
                                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium text-ink hover:bg-slate-50 text-left"
                            >
                                <Icon className="w-4 h-4 text-slate-500" />
                                {opt.label}
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

export default ExportMenu;
