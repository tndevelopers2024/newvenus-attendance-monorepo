// Export helpers: Excel (.xlsx), PDF and plain text. Heavy libraries are
// loaded on demand so they never weigh down the main bundle.

const clean = (v) => (v === null || v === undefined || v === '' ? '—' : v);
const asText = (v) => String(clean(v)).replace(/\s+/g, ' ').trim();

const stamp = () => new Date().toISOString().slice(0, 10);

const download = (blob, name) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const fileName = (base, ext) => `${base}-${stamp()}.${ext}`;

export const exportExcel = async ({ title, filename, columns, rows }) => {
    const { default: writeExcelFile } = await import('write-excel-file/browser');
    const header = columns.map((c) => ({ value: c, fontWeight: 'bold', backgroundColor: '#e2e8f0' }));
    const body = rows.map((r) =>
        r.map((v) => ({ value: typeof v === 'number' ? v : asText(v), type: typeof v === 'number' ? Number : String }))
    );
    const widths = columns.map((c, i) => ({
        width: Math.min(45, Math.max(String(c).length, ...rows.slice(0, 200).map((r) => asText(r[i]).length)) + 3)
    }));
    const blob = await writeExcelFile([header, ...body], {
        columns: widths,
        sheet: String(title).slice(0, 30).replace(/[\\/?*[\]:]/g, ' ')
    }).toBlob();
    download(blob, fileName(filename, 'xlsx'));
};

export const exportPdf = async ({ title, filename, columns, rows }) => {
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
    const doc = new jsPDF({ orientation: columns.length > 5 ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' });
    const width = doc.internal.pageSize.getWidth();

    doc.setFontSize(16);
    doc.setTextColor(15, 23, 42);
    doc.text('New Venus Clinic', 40, 42);
    doc.setFontSize(12);
    doc.text(title, 40, 62);
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(`Generated ${new Date().toLocaleString()} · ${rows.length} record${rows.length === 1 ? '' : 's'}`, 40, 78);

    autoTable(doc, {
        startY: 92,
        head: [columns],
        body: rows.map((r) => r.map(asText)),
        styles: { fontSize: 8, cellPadding: 5, overflow: 'linebreak' },
        headStyles: { fillColor: [15, 23, 42], textColor: 255 },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        margin: { left: 40, right: 40, bottom: 40 },
        didDrawPage: () => {
            const h = doc.internal.pageSize.getHeight();
            doc.setFontSize(8);
            doc.setTextColor(148, 163, 184);
            doc.text(`Page ${doc.getNumberOfPages()}`, width - 40, h - 20, { align: 'right' });
        }
    });
    doc.save(fileName(filename, 'pdf'));
};

export const exportText = async ({ title, filename, columns, rows }) => {
    const table = [columns.map(asText), ...rows.map((r) => r.map(asText))];
    const widths = columns.map((_, i) => Math.min(40, Math.max(...table.map((r) => r[i].length))));
    const fmt = (r) => r.map((c, i) => c.slice(0, widths[i]).padEnd(widths[i])).join('  |  ').trimEnd();
    const lines = [
        'New Venus Clinic',
        title,
        `Generated ${new Date().toLocaleString()} · ${rows.length} record${rows.length === 1 ? '' : 's'}`,
        '',
        fmt(table[0]),
        widths.map((w) => '-'.repeat(w)).join('--+--'),
        ...table.slice(1).map(fmt)
    ];
    download(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }), fileName(filename, 'txt'));
};

export const exporters = { excel: exportExcel, pdf: exportPdf, text: exportText };
