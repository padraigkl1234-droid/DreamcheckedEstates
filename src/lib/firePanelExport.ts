'use client';

// Exporting the Fire Panel log — whatever slice of it is on screen (the
// chosen period and kind) — as an Excel workbook or a PDF.
//
// Both libraries are loaded only when someone presses the button, so neither
// weighs on the page itself.

import { drawDreamlandWordmark, drawInvictusCorner, drawInvictusFooter } from '@/lib/brandMark';
import { BAND_LABEL, HIT, healthBand, type LogRow } from '@/lib/firePanel';

export interface LogExportMeta {
  teamName: string;
  /** e.g. "Last 30 days". */
  rangeLabel: string;
  /** e.g. "All kinds", "Fires only". */
  kindLabel: string;
  /** Health at the moment of export. */
  healthNow: number;
  generatedAt: Date;
}

const dateTime = (ms: number) =>
  new Date(ms).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const fileStamp = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const fileName = (meta: LogExportMeta, ext: string) =>
  `fire-panel-log-${meta.rangeLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${fileStamp(meta.generatedAt)}.${ext}`;

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Counts by kind, for the summary at the top of both exports. */
function tally(rows: LogRow[]) {
  const n = (k: string) => rows.filter((r) => r.kind === k).length;
  return { fires: n('Fire'), faults: n('Fault'), disablements: n('Disablement'), enables: n('Enable') };
}

// ---- Excel -------------------------------------------------------------------

export async function exportLogXlsx(rows: LogRow[], meta: LogExportMeta) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'INVICTUS';
  wb.created = meta.generatedAt;

  const ws = wb.addWorksheet('Fire panel log', {
    views: [{ state: 'frozen', ySplit: 6 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  ws.columns = [
    { key: 'at', width: 20 },
    { key: 'kind', width: 16 },
    { key: 'zone', width: 30 },
    { key: 'notes', width: 60 },
    { key: 'by', width: 20 },
    { key: 'loggedAt', width: 20 },
    { key: 'before', width: 15 },
    { key: 'after', width: 15 },
    { key: 'change', width: 10 },
  ];

  // A short heading block above the table.
  const t = tally(rows);
  ws.getCell('A1').value = 'Fire panel log';
  ws.getCell('A1').font = { bold: true, size: 16 };
  ws.getCell('A2').value = `${meta.teamName} · ${meta.rangeLabel} · ${meta.kindLabel}`;
  ws.getCell('A3').value = `Health now: ${meta.healthNow}% (${BAND_LABEL[healthBand(meta.healthNow)]}) · Exported ${dateTime(meta.generatedAt.getTime())}`;
  ws.getCell('A4').value =
    `${t.fires} fire${t.fires === 1 ? '' : 's'}, ${t.faults} fault${t.faults === 1 ? '' : 's'}, ` +
    `${t.disablements} disablement${t.disablements === 1 ? '' : 's'}, ${t.enables} enable${t.enables === 1 ? '' : 's'} · ` +
    `Scoring: fire −${HIT.fire}%, fault −${HIT.fault}%, disablement −${HIT.disablement}%`;
  for (const c of ['A2', 'A3', 'A4']) ws.getCell(c).font = { color: { argb: 'FF55514A' } };

  const head = ws.getRow(6);
  head.values = ['When', 'Kind', 'Zone / device', 'Notes', 'Logged by', 'Logged at', 'Health before', 'Health after', 'Change'];
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1C1A17' } };
    cell.alignment = { vertical: 'middle' };
  });
  head.height = 20;

  rows.forEach((r, i) => {
    const row = ws.getRow(7 + i);
    const change = r.after - r.before;
    row.values = [
      new Date(r.at),
      r.kind,
      r.zone,
      r.notes,
      r.by,
      r.loggedAt ? new Date(r.loggedAt) : '',
      r.before / 100,
      r.after / 100,
      change,
    ];
    row.getCell(1).numFmt = 'dd mmm yyyy hh:mm';
    row.getCell(6).numFmt = 'dd mmm yyyy hh:mm';
    row.getCell(7).numFmt = '0%';
    row.getCell(8).numFmt = '0%';
    row.getCell(9).numFmt = '+0;-0;0';
    row.getCell(4).alignment = { wrapText: true, vertical: 'top' };
    row.alignment = { vertical: 'top' };
    if (change < 0) row.getCell(9).font = { color: { argb: 'FFA92420' }, bold: true };
    if (change > 0) row.getCell(9).font = { color: { argb: 'FF0E6B47' }, bold: true };
    if (r.kind === 'Fire') row.getCell(2).font = { color: { argb: 'FFA92420' }, bold: true };
    if (i % 2 === 1) {
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F1E8' } };
      });
    }
  });

  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6 + Math.max(rows.length, 1), column: 9 } };

  const buf = await wb.xlsx.writeBuffer();
  save(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), fileName(meta, 'xlsx'));
}

// ---- PDF -------------------------------------------------------------------

export async function exportLogPdf(rows: LogRow[], meta: LogExportMeta) {
  // jsPDF's built-in fonts only cover Windows-1252, so this section sticks to
  // plain characters: "to" rather than an arrow, a hyphen rather than a minus.
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default;

  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const left = 40;
  const right = pageW - 40;
  const ink: [number, number, number] = [28, 26, 23];

  drawInvictusCorner(doc, right, 46);
  let y = drawDreamlandWordmark(doc, left, 50) + 28;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(...ink);
  doc.text('Fire panel log', left, y);
  y += 18;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(85, 81, 74);
  doc.text(`${meta.teamName} · ${meta.rangeLabel} · ${meta.kindLabel}`, left, y);
  y += 14;
  doc.text(`Health now: ${meta.healthNow}% (${BAND_LABEL[healthBand(meta.healthNow)]}) · Exported ${dateTime(meta.generatedAt.getTime())}`, left, y);
  y += 14;
  const t = tally(rows);
  doc.text(
    `${t.fires} fire${t.fires === 1 ? '' : 's'}, ${t.faults} fault${t.faults === 1 ? '' : 's'}, ` +
      `${t.disablements} disablement${t.disablements === 1 ? '' : 's'}, ${t.enables} enable${t.enables === 1 ? '' : 's'} in this period. ` +
      `Scoring: fire -${HIT.fire}%, fault -${HIT.fault}%, disablement -${HIT.disablement}%.`,
    left,
    y
  );
  y += 12;

  if (rows.length === 0) {
    y += 20;
    doc.setFontSize(11);
    doc.text('Nothing was logged in this period.', left, y);
  } else {
    autoTable(doc, {
      startY: y + 10,
      head: [['When', 'Kind', 'Zone / device', 'Notes', 'Logged by', 'Health']],
      body: rows.map((r) => {
        const change = r.after - r.before;
        return [
          dateTime(r.at),
          r.kind,
          r.zone || '—',
          r.notes || '',
          r.by,
          `${r.before}% to ${r.after}%${change ? ` (${change > 0 ? '+' : ''}${change})` : ''}`,
        ];
      }),
      headStyles: { fillColor: ink, textColor: 255, fontSize: 9, cellPadding: 6 },
      bodyStyles: { fontSize: 9, textColor: [40, 40, 40], cellPadding: 6, valign: 'top', lineColor: [226, 226, 226], lineWidth: 0.5 },
      alternateRowStyles: { fillColor: [244, 241, 232] },
      columnStyles: {
        0: { cellWidth: 104 },
        1: { cellWidth: 82 },
        2: { cellWidth: 140 },
        4: { cellWidth: 96 },
        5: { cellWidth: 110 },
      },
      rowPageBreak: 'avoid',
      // Fires stand out in red, and so does any change in health.
      didParseCell: (data) => {
        if (data.section !== 'body') return;
        const r = rows[data.row.index];
        if (data.column.index === 1 && r.kind === 'Fire') {
          data.cell.styles.textColor = [169, 36, 32];
          data.cell.styles.fontStyle = 'bold';
        }
        if (data.column.index === 5) {
          const change = r.after - r.before;
          if (change < 0) data.cell.styles.textColor = [169, 36, 32];
          if (change > 0) data.cell.styles.textColor = [14, 107, 71];
        }
      },
      margin: { left, right: 40, bottom: 56 },
    });
  }

  // A footer on every page, once they all exist.
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    drawInvictusFooter(doc, left, right, pageH - 30, meta.generatedAt);
  }
  doc.save(fileName(meta, 'pdf'));
}
