import { jsPDF } from 'jspdf';
import { MedicalEvent, PersonalData } from '../types';
import { LabSeries, LAB_GROUPS, Evolution } from './labCatalog';

// PDF comparativo de laboratorio para el médico: una tabla por grupo con el valor de cada
// parámetro en cada análisis seleccionado, el rango normal, la variación y un mini gráfico.

const MAX_DATE_COLS = 7; // más fechas que esto se reparten en varias tablas

// Las fuentes estándar de jsPDF solo tienen Latin-1: se reemplaza lo demás.
const t = (s: string) =>
  s.replace(/[–—]/g, '-').replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
    .replace(/[^\x00-\xFF]/g, '');

const fmt = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: n >= 100 ? 0 : 2 });
const fmtDate = (d: string) => d.split('-').reverse().join('/');
const pctText = (p?: number) => (p === undefined ? '-' : `${p > 0 ? '+' : ''}${p.toFixed(1).replace('.', ',')}%`);

function rangeText(s: LabSeries) {
  if (s.refLow !== undefined && s.refHigh !== undefined) return `${fmt(s.refLow)} - ${fmt(s.refHigh)}`;
  if (s.refHigh !== undefined) return `hasta ${fmt(s.refHigh)}`;
  if (s.refLow !== undefined) return `desde ${fmt(s.refLow)}`;
  return '-';
}

const EVOLUTION_TEXT: Record<Evolution, string> = {
  'en rango': 'En rango',
  'volvió al rango': 'Volvió al rango',
  'salió del rango': 'Salió del rango',
  'mejora': 'Se acerca al rango',
  'empeora': 'Se aleja del rango',
  'sin cambios': 'Fuera de rango, igual',
  'primer valor': 'Primer valor',
  'sin rango': 'Sin rango',
};

const isOut = (s: LabSeries, v: number) =>
  (s.refLow !== undefined && v < s.refLow) || (s.refHigh !== undefined && v > s.refHigh);

export function generateLabComparisonPDF(personal: PersonalData | undefined, analyses: MedicalEvent[], series: LabSeries[]) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 12;
  let y = 16;
  const patient = personal?.fullName?.trim() || '';

  const header = () => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(150, 150, 150);
    doc.text(t(`Comparativo de laboratorio${patient ? ` - ${patient}` : ''}`), M, 9);
    doc.setDrawColor(230, 230, 230);
    doc.line(M, 11, W - M, 11);
  };
  const ensure = (h: number) => {
    if (y + h > H - 12) { doc.addPage(); header(); y = 17; return true; }
    return false;
  };

  // --- Encabezado ---
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  doc.text(t('Análisis de laboratorio - comparativo'), M, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  const info = [
    patient && `Paciente: ${patient}`,
    personal?.birthDate && `Nacimiento: ${fmtDate(personal.birthDate)}`,
    personal?.diagnosis && `Diagnóstico: ${personal.diagnosis}`,
  ].filter(Boolean).join('   ·   ');
  if (info) { doc.text(doc.splitTextToSize(t(info.replace(/·/g, '|')), W - 2 * M), M, y); y += 5; }
  doc.text(t(`Generado el ${new Date().toLocaleDateString('es-AR', { day: '2-digit', month: 'long', year: 'numeric' })}`), M, y);
  y += 6;

  // --- Análisis incluidos ---
  const sorted = [...analyses].sort((a, b) => a.date.localeCompare(b.date));
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(30, 41, 59);
  doc.text(t(`Análisis incluidos (${sorted.length})`), M, y);
  y += 5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  for (const e of sorted) {
    ensure(4.5);
    const extra = [
      e.institution && !e.title.includes(e.institution) ? e.institution : '',
      e.professional ? `Solicitó: ${e.professional}` : '',
    ].filter(Boolean).join(' - ');
    doc.text(t(`${fmtDate(e.date)}   ${e.title}${extra ? ` (${extra})` : ''}`), M + 2, y);
    y += 4.2;
  }
  y += 2;

  // --- Fuera de rango en el último valor ---
  const out = series.filter((s) => s.status === 'bajo' || s.status === 'alto');
  if (out.length) {
    ensure(10);
    doc.setFillColor(255, 247, 237);
    const lines = doc.splitTextToSize(
      t(`Fuera de rango en su último valor: ${out.map((s) => `${s.label} ${s.last.qualifier ?? ''}${fmt(s.last.value)}${s.unit ? ' ' + s.unit : ''} (${s.status}, ${fmtDate(s.last.date)})`).join('; ')}.`),
      W - 2 * M - 6,
    );
    const h = lines.length * 4 + 4;
    doc.rect(M, y - 1, W - 2 * M, h, 'F');
    doc.setTextColor(154, 52, 18);
    doc.setFontSize(8.5);
    doc.text(lines, M + 3, y + 3);
    y += h + 4;
  }

  // --- Tablas: una por grupo, con columnas solo para las fechas que tienen valores de ese grupo ---
  const colParam = 40, colUnit = 16, colRange = 24, colDate = 18, colVar = 15, colEvo = 28, colChart = 24;
  const ROW = 6.2;

  for (const g of LAB_GROUPS) {
    const rows = series.filter((s) => s.group === g);
    if (!rows.length) continue;
    const groupDates = [...new Set(rows.flatMap((s) => s.points.map((p) => p.date)))].sort();
    const chunks: string[][] = [];
    for (let i = 0; i < groupDates.length; i += MAX_DATE_COLS) chunks.push(groupDates.slice(i, i + MAX_DATE_COLS));

    chunks.forEach((dates, ci) => {
      const xDates = M + colParam + colUnit + colRange;
      const xVar = xDates + dates.length * colDate;
      const xEvo = xVar + colVar;
      const xChart = xEvo + colEvo;
      const tableW = xChart + colChart - M;
      const last = ci === chunks.length - 1; // variación, evolución y gráfico van en la tabla de las fechas más nuevas
      const w = last ? tableW : xVar - M;

      const headRow = () => {
        doc.setFillColor(241, 245, 249);
        doc.rect(M, y, w, ROW, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(71, 85, 105);
        const ty = y + 4.2;
        doc.text(t('Parámetro'), M + 1.5, ty);
        doc.text('Unidad', M + colParam + 1, ty);
        doc.text('Rango normal', M + colParam + colUnit + 1, ty);
        dates.forEach((d, i) => doc.text(fmtDate(d), xDates + (i + 1) * colDate - 1.5, ty, { align: 'right' }));
        if (last) {
          doc.text('vs. ant.', xVar + colVar - 1.5, ty, { align: 'right' });
          doc.text(t('Evolución'), xEvo + 1.5, ty);
          doc.text(t('Gráfico'), xChart + 1.5, ty);
        }
        y += ROW;
      };

      const tRows = rows.filter((s) => s.points.some((p) => dates.includes(p.date)));
      ensure(ROW * Math.min(tRows.length + 1, 4) + 6);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(30, 41, 59);
      doc.text(t(g.toUpperCase() + (chunks.length > 1 ? `  (${fmtDate(dates[0])} a ${fmtDate(dates[dates.length - 1])})` : '')), M, y + 3);
      y += 5;
      headRow();

      tRows.forEach((s, ri) => {
        if (ensure(ROW)) headRow();
        if (ri % 2 === 1) { doc.setFillColor(250, 250, 252); doc.rect(M, y, w, ROW, 'F'); }
        const ty = y + 4.2;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(15, 23, 42);
        doc.text(doc.splitTextToSize(t(s.label), colParam - 2)[0], M + 1.5, ty);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(100, 116, 139);
        doc.text(doc.splitTextToSize(t(s.unit ?? ''), colUnit - 2)[0] ?? '', M + colParam + 1, ty);
        doc.text(doc.splitTextToSize(t(rangeText(s)), colRange - 2)[0], M + colParam + colUnit + 1, ty);

        dates.forEach((d, i) => {
          const p = [...s.points].reverse().find((x) => x.date === d);
          const x = xDates + (i + 1) * colDate - 1.5;
          if (!p) { doc.setTextColor(203, 213, 225); doc.setFont('helvetica', 'normal'); doc.text('-', x, ty, { align: 'right' }); return; }
          const o = isOut(s, p.value);
          doc.setFont('helvetica', o ? 'bold' : 'normal');
          doc.setFontSize(8);
          if (o) doc.setTextColor(194, 65, 12); else doc.setTextColor(15, 23, 42);
          doc.text(t(`${p.qualifier ?? ''}${fmt(p.value)}${o ? (s.refLow !== undefined && p.value < s.refLow ? ' L' : ' H') : ''}`), x, ty, { align: 'right' });
        });

        if (last) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.5);
          doc.setTextColor(71, 85, 105);
          doc.text(pctText(s.changePrevPct), xVar + colVar - 1.5, ty, { align: 'right' });
          const evoBad = ['salió del rango', 'empeora', 'sin cambios'].includes(s.evolution);
          const evoGood = ['volvió al rango', 'mejora'].includes(s.evolution);
          if (evoBad) doc.setTextColor(194, 65, 12); else if (evoGood) doc.setTextColor(21, 128, 61); else doc.setTextColor(100, 116, 139);
          doc.text(t(EVOLUTION_TEXT[s.evolution]), xEvo + 1.5, ty);

          // Mini gráfico de toda la serie (franja verde = rango normal).
          if (s.points.length >= 2) {
            const cx = xChart + 2, cw = colChart - 4, cy = y + 1.1, ch = ROW - 2.2;
            const vals = s.points.map((p) => p.value);
            let lo = Math.min(...vals, s.refLow ?? Infinity), hi = Math.max(...vals, s.refHigh ?? -Infinity);
            if (hi === lo) { hi += 1; lo -= 1; }
            const yy = (v: number) => cy + ch - ((v - lo) / (hi - lo)) * ch;
            const t0 = new Date(s.points[0].date).getTime(), t1 = new Date(s.points[s.points.length - 1].date).getTime();
            const xx = (d: string) => cx + (t1 === t0 ? cw / 2 : ((new Date(d).getTime() - t0) / (t1 - t0)) * cw);
            if (s.refLow !== undefined || s.refHigh !== undefined) {
              const top = yy(s.refHigh ?? hi), bot = yy(s.refLow ?? lo);
              doc.setFillColor(220, 252, 231);
              doc.rect(cx, top, cw, Math.max(bot - top, 0.3), 'F');
            }
            doc.setDrawColor(37, 99, 235);
            doc.setLineWidth(0.35);
            for (let i = 1; i < s.points.length; i++) {
              doc.line(xx(s.points[i - 1].date), yy(s.points[i - 1].value), xx(s.points[i].date), yy(s.points[i].value));
            }
            s.points.forEach((p) => {
              if (isOut(s, p.value)) doc.setFillColor(194, 65, 12); else doc.setFillColor(37, 99, 235);
              doc.circle(xx(p.date), yy(p.value), 0.5, 'F');
            });
            doc.setLineWidth(0.2);
          }
        }
        y += ROW;
      });
      doc.setDrawColor(226, 232, 240);
      doc.line(M, y, M + w, y);
      y += 5;
    });
  }

  // --- Nota ---
  ensure(12);
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(doc.splitTextToSize(t(
    'En naranja y con L (bajo) o H (alto): valores fuera del rango normal informado por el laboratorio (se usa el rango del informe más reciente). ' +
    '"vs. ant." compara el último valor con el anterior. "Evolución" indica si el último valor se acerca o se aleja del rango. ' +
    'Resumen generado por el paciente a partir de sus informes; los valores originales están en cada informe de laboratorio.',
  ), W - 2 * M), M, y);

  // Números de página
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(150, 150, 150);
    doc.text(`${i} / ${n}`, W - M, H - 6, { align: 'right' });
  }

  const last = sorted[sorted.length - 1]?.date ?? '';
  doc.save(`Laboratorio_comparativo${patient ? '_' + patient.replace(/\s+/g, '_') : ''}${last ? '_' + last : ''}.pdf`);
}
