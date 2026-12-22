import React, { useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceArea, ReferenceLine,
} from 'recharts';
import { FlaskConical, FileUp, ChevronDown, ChevronRight, ArrowUpRight, ArrowDownRight, Minus, AlertTriangle, Info, ListChecks, FileDown, Search, X } from 'lucide-react';
import { MedicalEvent, PersonalData } from '../types';
import { generateLabComparisonPDF } from '../utils/labPdf';
import { buildLabSeries, LabSeries, Evolution, LAB_GROUPS, eventLabValues, paramInfo, normalizeName, findParam } from '../utils/labCatalog';
import LabImportModal, { LabImportItem } from './LabImportModal';

interface Props {
  events: MedicalEvent[];
  personalData?: PersonalData;
  onImport: (items: LabImportItem[]) => void;
}

// Análisis que el usuario sacó de la comparación. Se guardan los excluidos (no los incluidos)
// para que un análisis nuevo entre en la comparación sin tener que marcarlo.
const EXCLUDED_KEY = 'hc-lab-excluded';
const loadExcluded = (): string[] => {
  try { return JSON.parse(localStorage.getItem(EXCLUDED_KEY) || '[]'); } catch { return []; }
};

const TREATMENT_TYPES = ['Cirugía', 'Quimioterapia', 'Radioterapia', 'Inmunoterapia'];
const SERIES_COLOR = '#2563eb';
const OUT_COLOR = '#c2410c';
const BAND_COLOR = '#16a34a';

const fmt = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: n >= 100 ? 0 : 2 });
const fmtDate = (d: string) => d.split('-').reverse().join('/');
const shortDate = (t: number) => new Date(t).toLocaleDateString('es-AR', { day: '2-digit', month: 'short', year: '2-digit' });
const dayTime = (d: string) => new Date(`${d}T12:00:00`).getTime();
const signedPct = (p?: number) => (p === undefined ? '—' : `${p > 0 ? '+' : ''}${p.toFixed(1).replace('.', ',')} %`);

const EVOLUTION_VIEW: Record<Evolution, { text: string; cls: string }> = {
  'en rango': { text: 'En rango', cls: 'text-slate-500' },
  'volvió al rango': { text: '✓ Volvió al rango', cls: 'text-green-700 font-semibold' },
  'salió del rango': { text: '⚠ Salió del rango', cls: 'text-orange-700 font-semibold' },
  'mejora': { text: '↗ Se acerca al rango', cls: 'text-green-700' },
  'empeora': { text: '↘ Se aleja del rango', cls: 'text-orange-700' },
  'sin cambios': { text: 'Fuera de rango, sin cambios', cls: 'text-orange-700' },
  'primer valor': { text: 'Primer valor', cls: 'text-slate-400' },
  'sin rango': { text: 'Sin rango de referencia', cls: 'text-slate-400' },
};

function rangeLabel(s: LabSeries) {
  if (s.refLow !== undefined && s.refHigh !== undefined) return `${fmt(s.refLow)} – ${fmt(s.refHigh)}`;
  if (s.refHigh !== undefined) return `hasta ${fmt(s.refHigh)}`;
  if (s.refLow !== undefined) return `desde ${fmt(s.refLow)}`;
  return '—';
}

function StatusBadge({ s }: { s: LabSeries }) {
  if (s.status === 'bajo' || s.status === 'alto') {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-orange-100 text-orange-800">
        <AlertTriangle className="w-3 h-3" />{s.status === 'bajo' ? 'Bajo' : 'Alto'}
      </span>
    );
  }
  return null;
}

function TrendIcon({ s }: { s: LabSeries }) {
  if (s.trend === 'sube') return <span className="inline-flex items-center gap-0.5 text-slate-600"><ArrowUpRight className="w-3.5 h-3.5" />Sube</span>;
  if (s.trend === 'baja') return <span className="inline-flex items-center gap-0.5 text-slate-600"><ArrowDownRight className="w-3.5 h-3.5" />Baja</span>;
  if (s.trend === 'estable') return <span className="inline-flex items-center gap-0.5 text-slate-500"><Minus className="w-3.5 h-3.5" />Estable</span>;
  return <span className="text-slate-300">—</span>;
}

function SeriesChart({ s, treatments }: { s: LabSeries; treatments: MedicalEvent[] }) {
  const data = s.points.map((p) => ({ t: dayTime(p.date), value: p.value, date: p.date, qualifier: p.qualifier }));
  const t0 = data[0].t;
  const t1 = data[data.length - 1].t;
  const pad = Math.max((t1 - t0) * 0.06, 86_400_000 * 5);
  const domain: [number, number] = [t0 - pad, t1 + pad];
  const marks = treatments.filter((e) => {
    const t = dayTime(e.date);
    return t >= domain[0] && t <= domain[1];
  });
  const outOfRange = (v: number) => (s.refLow !== undefined && v < s.refLow) || (s.refHigh !== undefined && v > s.refHigh);

  return (
    <div className="space-y-1" data-testid="lab-chart">
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 18, right: 16, bottom: 4, left: 4 }}>
            <CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="t" type="number" domain={domain} scale="time" tickFormatter={shortDate} tick={{ fontSize: 10, fill: '#64748b' }} stroke="#cbd5e1" />
            {/* Escala automática con valores redondos; la franja del rango normal la amplía si hace falta. */}
            <YAxis domain={['auto', 'auto']} tickFormatter={(v) => fmt(v)} tick={{ fontSize: 10, fill: '#64748b' }} stroke="#cbd5e1" width={56} />
            {(s.refLow !== undefined || s.refHigh !== undefined) && (
              <ReferenceArea y1={s.refLow ?? 0} y2={s.refHigh} fill={BAND_COLOR} fillOpacity={0.09} stroke="none" ifOverflow="extendDomain" />
            )}
            {marks.map((e) => (
              <ReferenceLine key={e.id} x={dayTime(e.date)} stroke="#94a3b8" strokeDasharray="4 3"
                label={{ value: e.type === 'Inmunoterapia' ? 'Inmuno' : e.type === 'Quimioterapia' ? 'Quimio' : e.type === 'Radioterapia' ? 'Radio' : 'Cirugía', position: 'top', fontSize: 9, fill: '#64748b' }} />
            ))}
            <Tooltip
              labelFormatter={(t) => fmtDate(new Date(Number(t)).toISOString().slice(0, 10))}
              formatter={(v: number, _n, item: any) => [`${item?.payload?.qualifier ?? ''}${fmt(v)} ${s.unit ?? ''}${outOfRange(v) ? ' (fuera de rango)' : ''}`, s.label]}
              contentStyle={{ fontSize: 12, borderRadius: 8 }}
            />
            <Line
              type="linear" dataKey="value" stroke={SERIES_COLOR} strokeWidth={2} isAnimationActive={false}
              dot={(props: any) => {
                const out = outOfRange(props.payload.value);
                return <circle key={props.index} cx={props.cx} cy={props.cy} r={out ? 5 : 4} fill={out ? OUT_COLOR : SERIES_COLOR} stroke="#fff" strokeWidth={2} />;
              }}
              activeDot={{ r: 6 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="text-[10px] text-slate-500 flex flex-wrap gap-x-4">
        <span><span className="inline-block w-3 h-2 align-middle mr-1" style={{ background: BAND_COLOR, opacity: 0.25 }} />Rango normal ({s.refText || rangeLabel(s)})</span>
        <span><span className="inline-block w-2 h-2 rounded-full align-middle mr-1" style={{ background: OUT_COLOR }} />Fuera de rango</span>
        {marks.length > 0 && <span>Líneas punteadas: tratamientos</span>}
      </p>
    </div>
  );
}

const STEP_SAME_PCT = 1; // cambios menores al 1 % entre dos análisis se muestran como "igual"

function stepChange(prev: { value: number; qualifier?: string } | undefined, cur: { value: number; qualifier?: string }) {
  if (!prev) return { text: 'Primer valor', cls: 'text-slate-400' };
  if (prev.qualifier || cur.qualifier) return { text: cur.value === prev.value ? '= Igual' : 'Sin comparación exacta', cls: 'text-slate-500' };
  const p = prev.value === 0 ? (cur.value === 0 ? 0 : 100) : ((cur.value - prev.value) / Math.abs(prev.value)) * 100;
  if (Math.abs(p) < STEP_SAME_PCT) return { text: '= Igual', cls: 'text-slate-500' };
  const pctTxt = `${p > 0 ? '+' : ''}${p.toFixed(1).replace('.', ',')} %`;
  return p > 0 ? { text: `↑ Subió ${pctTxt}`, cls: 'text-slate-700 font-semibold' } : { text: `↓ Bajó ${pctTxt}`, cls: 'text-slate-700 font-semibold' };
}

function summarySentence(s: LabSeries) {
  if (s.points.length < 2) return `Hay un solo valor, del ${fmtDate(s.last.date)}.`;
  const unit = s.unit ? ` ${s.unit}` : '';
  const from = `${s.first.qualifier ?? ''}${fmt(s.first.value)}${unit}`;
  const to = `${s.last.qualifier ?? ''}${fmt(s.last.value)}${unit}`;
  const trend = s.trend === 'sube' ? 'tiende a subir' : s.trend === 'baja' ? 'tiende a bajar' : 'se mantiene estable';
  return `${s.points.length} valores entre el ${fmtDate(s.first.date)} y el ${fmtDate(s.last.date)}: pasó de ${from} a ${to} (${signedPct(s.changeFirstPct)}) y en todo el período ${trend}.`;
}

function LabSearch({ all, events, treatments }: { all: LabSeries[]; events: MedicalEvent[]; treatments: MedicalEvent[] }) {
  const [query, setQuery] = useState('');
  const q = normalizeName(query);
  const results = useMemo(() => {
    if (q.length < 2) return [];
    const viaCatalog = findParam(query)?.key;
    return all.filter((s) => {
      if (s.key === viaCatalog) return true;
      const names = [s.label, s.key.replace(/_/g, ' ')];
      for (const e of events) for (const v of eventLabValues(e)) if (v.key === s.key) names.push(v.name);
      return names.some((n) => normalizeName(n).includes(q));
    });
  }, [q, all, events]);
  const titleOf = (id: string) => events.find((e) => e.id === id)?.title ?? '';

  return (
    <section className="bg-white rounded-2xl border border-slate-100 shadow-sm p-4 space-y-4" id="lab-search">
      <div>
        <label htmlFor="lab-search-input" className="text-sm font-semibold text-slate-700 flex items-center gap-2 mb-2">
          <Search className="w-4 h-4 text-blue-600" /> Buscar un valor
        </label>
        <div className="relative max-w-md">
          <input
            id="lab-search-input" list="lab-search-options" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Escribe, por ejemplo: creatinina, TSH, plaquetas…"
            className="w-full pl-3 pr-9 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200"
            autoComplete="off"
          />
          {query && (
            <button onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer" aria-label="Borrar búsqueda">
              <X className="w-4 h-4" />
            </button>
          )}
          <datalist id="lab-search-options">
            {all.map((s) => <option key={s.key} value={s.label} />)}
          </datalist>
        </div>
        <p className="text-[11px] text-slate-500 mt-1">Busca en todos tus análisis, también en los que no están marcados para comparar.</p>
      </div>

      {q.length >= 2 && results.length === 0 && (
        <p className="text-sm text-slate-500" data-testid="lab-search-empty">No encontré "{query}" en tus análisis.</p>
      )}

      {results.map((s) => (
        <div key={s.key} className="border border-slate-100 rounded-xl p-4 space-y-3" data-testid="lab-search-result">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="font-bold text-slate-900">{s.label} {s.unit && <span className="font-normal text-slate-400 text-sm">({s.unit})</span>}</h4>
            <span className="text-xs text-slate-500">{s.group} · Rango normal: {s.refText || rangeLabel(s)}</span>
          </div>
          <p className="text-sm text-slate-700">{summarySentence(s)}</p>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
            <div className="bg-slate-50 rounded-lg p-2"><p className="text-[10px] uppercase text-slate-400 font-bold">Último</p><p className="font-bold text-slate-900">{s.last.qualifier ?? ''}{fmt(s.last.value)} <span className="font-normal text-slate-400">{s.unit}</span> <StatusBadge s={s} /></p><p className="text-slate-500">{fmtDate(s.last.date)}</p></div>
            <div className="bg-slate-50 rounded-lg p-2"><p className="text-[10px] uppercase text-slate-400 font-bold">vs. anterior</p><p className="font-bold text-slate-900">{signedPct(s.changePrevPct)}</p></div>
            <div className="bg-slate-50 rounded-lg p-2"><p className="text-[10px] uppercase text-slate-400 font-bold">vs. primero</p><p className="font-bold text-slate-900">{signedPct(s.changeFirstPct)}</p></div>
            <div className="bg-slate-50 rounded-lg p-2"><p className="text-[10px] uppercase text-slate-400 font-bold">Mín – máx</p><p className="font-bold text-slate-900">{fmt(s.min)} – {fmt(s.max)}</p></div>
            <div className="bg-slate-50 rounded-lg p-2"><p className="text-[10px] uppercase text-slate-400 font-bold">Tendencia</p><p className="font-bold"><TrendIcon s={s} /></p><p className={EVOLUTION_VIEW[s.evolution].cls}>{EVOLUTION_VIEW[s.evolution].text}</p></div>
          </div>
          {s.points.length >= 2 && <SeriesChart s={s} treatments={treatments} />}
          <div className="overflow-x-auto">
            <table className="w-full text-xs" data-testid="lab-search-table">
              <thead className="text-[10px] uppercase tracking-wider text-slate-400">
                <tr><th className="p-2 text-left">Fecha</th><th className="p-2 text-right">Valor</th><th className="p-2 text-left">Respecto del anterior</th><th className="p-2 text-left">Estado</th><th className="p-2 text-left">Análisis</th></tr>
              </thead>
              <tbody>
                {[...s.points].map((p, i) => ({ p, ch: stepChange(s.points[i - 1], p) })).reverse().map(({ p, ch }) => {
                  const low = s.refLow !== undefined && p.value < s.refLow;
                  const high = s.refHigh !== undefined && p.value > s.refHigh;
                  return (
                    <tr key={p.eventId + p.date} className="border-t border-slate-100">
                      <td className="p-2 font-semibold text-slate-800 whitespace-nowrap">{fmtDate(p.date)}</td>
                      <td className={`p-2 text-right font-mono whitespace-nowrap ${low || high ? 'text-orange-700 font-bold' : 'text-slate-900'}`}>{p.qualifier ?? ''}{fmt(p.value)} {s.unit}</td>
                      <td className={`p-2 whitespace-nowrap ${ch.cls}`}>{ch.text}</td>
                      <td className="p-2 whitespace-nowrap">{low ? <span className="text-orange-700 font-semibold">Bajo</span> : high ? <span className="text-orange-700 font-semibold">Alto</span> : s.refLow === undefined && s.refHigh === undefined ? <span className="text-slate-400">—</span> : <span className="text-green-700">En rango</span>}</td>
                      <td className="p-2 text-slate-500">{titleOf(p.eventId)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </section>
  );
}

export default function LabEvolutionPanel({ events, personalData, onImport }: Props) {
  const [showImport, setShowImport] = useState(false);
  const [onlyOut, setOnlyOut] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const [excluded, setExcluded] = useState<string[]>(loadExcluded);
  const [showPicker, setShowPicker] = useState(false);
  useEffect(() => {
    try { localStorage.setItem(EXCLUDED_KEY, JSON.stringify(excluded)); } catch { /* sin lugar: no se recuerda */ }
  }, [excluded]);

  const labEvents = useMemo(
    () => events
      .filter((e) => e.type === 'Laboratorio' && eventLabValues(e).length > 0)
      .sort((a, b) => b.date.localeCompare(a.date)),
    [events],
  );
  const included = useMemo(() => labEvents.filter((e) => !excluded.includes(e.id)), [labEvents, excluded]);
  const series = useMemo(() => buildLabSeries(included), [included]);
  const allSeries = useMemo(() => buildLabSeries(labEvents), [labEvents]);
  const toggleEvent = (id: string) =>
    setExcluded((x) => (x.includes(id) ? x.filter((i) => i !== id) : [...x, id]));
  const setAll = (on: boolean) =>
    setExcluded((x) => (on ? x.filter((id) => !labEvents.some((e) => e.id === id)) : [...new Set([...x, ...labEvents.map((e) => e.id)])]));
  const treatments = events.filter((e) => TREATMENT_TYPES.includes(e.type));
  const lastDate = series.reduce((d, s) => (s.last.date > d ? s.last.date : d), '');
  const outNow = series.filter((s) => s.last.date === lastDate && (s.status === 'bajo' || s.status === 'alto'));
  const visible = onlyOut ? series.filter((s) => s.status === 'bajo' || s.status === 'alto') : series;
  const groups = LAB_GROUPS.map((g) => ({ g, items: visible.filter((s) => s.group === g) })).filter((x) => x.items.length);

  return (
    <div className="space-y-6" id="lab-evolution">
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-50 text-blue-600 rounded-xl"><FlaskConical className="w-6 h-6" /></div>
            <div>
              <h2 className="font-bold text-lg text-slate-800">Evolución de Laboratorio</h2>
              <p className="text-xs text-slate-500">Historial y estadística de cada valor, comparado con su rango normal y con tus tratamientos.</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
          {series.length > 0 && (
            <button
              onClick={() => generateLabComparisonPDF(personalData, included, visible)}
              className="px-4 py-2.5 bg-white border border-blue-200 hover:bg-blue-50 text-blue-700 font-bold rounded-xl text-sm flex items-center gap-2 cursor-pointer"
              id="btn-lab-pdf"
              title="Descarga un PDF con la comparación de los análisis seleccionados, para enviar a tu médico"
            >
              <FileDown className="w-4 h-4" /> PDF comparativo
            </button>
          )}
          <button onClick={() => setShowImport(true)} className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-sm flex items-center gap-2 cursor-pointer" id="btn-open-lab-import">
            <FileUp className="w-4 h-4" /> Cargar PDF de laboratorio
          </button>
          </div>
        </div>

        {series.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" id="lab-summary">
            <div className="bg-slate-50 rounded-xl p-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Análisis comparados</p>
              <p className="text-2xl font-bold text-slate-900">{included.length}{included.length !== labEvents.length && <span className="text-sm font-normal text-slate-400"> de {labEvents.length}</span>}</p>
              <p className="text-xs text-slate-500">{series.length} parámetros seguidos</p>
            </div>
            <div className="bg-slate-50 rounded-xl p-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Último análisis</p>
              <p className="text-2xl font-bold text-slate-900">{fmtDate(lastDate)}</p>
            </div>
            <div className={`rounded-xl p-4 ${outNow.length ? 'bg-orange-50' : 'bg-green-50'}`}>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Fuera de rango en el último</p>
              <p className="text-2xl font-bold text-slate-900">{outNow.length}</p>
              <p className="text-xs text-slate-600">{outNow.length ? outNow.map((s) => `${s.label} ${s.status === 'bajo' ? '↓' : '↑'}`).join(' · ') : 'Todos dentro del rango'}</p>
            </div>
          </div>
        )}
      </div>

      {labEvents.length > 0 && <LabSearch all={allSeries} events={labEvents} treatments={treatments} />}

      {labEvents.length > 0 && (
        <section className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden" id="lab-picker">
          <button
            onClick={() => setShowPicker((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 cursor-pointer"
            id="btn-lab-picker"
          >
            <span className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              <ListChecks className="w-4 h-4 text-blue-600" />
              Elegir qué análisis comparar
              <span className="font-normal text-slate-500">({included.length} de {labEvents.length} seleccionados)</span>
            </span>
            {showPicker ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
          </button>
          {showPicker && (
            <div className="border-t border-slate-100 p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button onClick={() => setAll(true)} className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer" id="btn-lab-all">Marcar todos</button>
                <button onClick={() => setAll(false)} className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer" id="btn-lab-none">Desmarcar todos</button>
                <span className="text-slate-500">Desmarca los que no quieras incluir en las tablas, los gráficos y el PDF comparativo.</span>
              </div>
              <ul className="divide-y divide-slate-100 border border-slate-100 rounded-xl">
                {labEvents.map((e) => {
                  const values = eventLabValues(e);
                  const groups = [...new Set(values.map((v) => paramInfo(v.key, v.name).group))]
                    .sort((a, b) => LAB_GROUPS.indexOf(a) - LAB_GROUPS.indexOf(b));
                  const on = !excluded.includes(e.id);
                  return (
                    <li key={e.id}>
                      <label className={`flex items-start gap-3 p-3 cursor-pointer hover:bg-blue-50/40 ${on ? '' : 'opacity-60'}`} data-testid="lab-picker-item">
                        <input type="checkbox" className="mt-0.5 w-4 h-4 accent-blue-600" checked={on} onChange={() => toggleEvent(e.id)} />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-baseline gap-x-2">
                            <span className="font-bold text-slate-900 text-sm">{fmtDate(e.date)}</span>
                            <span className="text-sm text-slate-700">{e.title}</span>
                          </span>
                          <span className="block text-[11px] text-slate-500">
                            {values.length} valores{e.institution ? ` · ${e.institution}` : ''}{e.professional ? ` · ${e.professional}` : ''}
                          </span>
                          <span className="flex flex-wrap gap-1 mt-1">
                            {groups.map((g) => (
                              <span key={g} className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{g}</span>
                            ))}
                          </span>
                          <span className="block text-[10px] text-slate-400 mt-1 truncate" title={values.map((v) => paramInfo(v.key, v.name).label).join(', ')}>
                            {values.map((v) => paramInfo(v.key, v.name).label).join(', ')}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>
      )}

      {series.length === 0 ? (
        <p className="text-sm text-slate-500 bg-white border border-dashed border-slate-200 rounded-xl p-8 text-center">
          {labEvents.length > 0
            ? 'No hay ningún análisis seleccionado. Abre "Elegir qué análisis comparar" y marca los que quieras ver.'
            : 'Todavía no hay valores de laboratorio. Toca "Cargar PDF de laboratorio" para leer tus informes.'}
        </p>
      ) : (
        <>
          <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer w-fit">
            <input type="checkbox" checked={onlyOut} onChange={(e) => setOnlyOut(e.target.checked)} id="chk-only-out" />
            Mostrar solo los valores fuera de rango en su último análisis (también en el PDF)
          </label>

          {groups.map(({ g, items }) => (
            <section key={g} className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden" data-testid="lab-group">
              <h3 className="px-4 py-3 text-xs font-bold uppercase tracking-wider text-slate-500 bg-slate-50 border-b border-slate-100">{g}</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-[10px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="p-2 pl-4 text-left">Parámetro</th>
                      <th className="p-2 text-right">Último</th>
                      <th className="p-2 text-left">Rango</th>
                      <th className="p-2 text-right">vs. anterior</th>
                      <th className="p-2 text-right">vs. primero</th>
                      <th className="p-2 text-right">Mín – máx</th>
                      <th className="p-2 text-left">Tendencia</th>
                      <th className="p-2 text-left">Evolución</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((s) => (
                      <React.Fragment key={s.key}>
                        <tr
                          className="border-t border-slate-100 hover:bg-blue-50/40 cursor-pointer"
                          onClick={() => setOpen((o) => ({ ...o, [s.key]: !o[s.key] }))}
                          data-testid="lab-series-row" data-key={s.key}
                        >
                          <td className="p-2 pl-4 font-semibold text-slate-800 whitespace-nowrap">
                            {open[s.key] ? <ChevronDown className="w-3.5 h-3.5 inline mr-1" /> : <ChevronRight className="w-3.5 h-3.5 inline mr-1" />}
                            {s.label} <span className="text-slate-400 font-normal">({s.points.length})</span>
                          </td>
                          <td className="p-2 text-right whitespace-nowrap">
                            <span className="font-bold text-slate-900">{s.last.qualifier ?? ''}{fmt(s.last.value)}</span> <span className="text-slate-400">{s.unit}</span>{' '}
                            <StatusBadge s={s} />
                            <div className="text-[10px] text-slate-400">{fmtDate(s.last.date)}</div>
                          </td>
                          <td className="p-2 text-slate-500 whitespace-nowrap">{rangeLabel(s)}</td>
                          <td className="p-2 text-right text-slate-600 whitespace-nowrap">{signedPct(s.changePrevPct)}</td>
                          <td className="p-2 text-right text-slate-600 whitespace-nowrap">{signedPct(s.changeFirstPct)}</td>
                          <td className="p-2 text-right text-slate-500 whitespace-nowrap">{fmt(s.min)} – {fmt(s.max)}</td>
                          <td className="p-2 whitespace-nowrap"><TrendIcon s={s} /></td>
                          <td className={`p-2 whitespace-nowrap ${EVOLUTION_VIEW[s.evolution].cls}`}>{EVOLUTION_VIEW[s.evolution].text}</td>
                        </tr>
                        {open[s.key] && (
                          <tr className="bg-slate-50/50">
                            <td colSpan={8} className="p-4">
                              <SeriesChart s={s} treatments={treatments} />
                              <table className="mt-2 text-[11px] text-slate-600">
                                <tbody>
                                  {[...s.points].reverse().map((p) => (
                                    <tr key={p.eventId + p.date}><td className="pr-4">{fmtDate(p.date)}</td><td className="text-right font-mono">{p.qualifier ?? ''}{fmt(p.value)} {s.unit}</td></tr>
                                  ))}
                                </tbody>
                              </table>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}

          <p className="text-[11px] text-slate-500 flex items-start gap-1.5">
            <Info className="w-3.5 h-3.5 shrink-0 mt-px" />
            "Evolución" compara el último valor con el anterior respecto de su rango normal; "Tendencia" mira todos los análisis.
            Son cálculos sobre tus datos, no una interpretación médica: consulta siempre con tu médico.
          </p>
        </>
      )}

      {showImport && (
        <LabImportModal
          events={events}
          onClose={() => setShowImport(false)}
          onImport={(items) => { onImport(items); setShowImport(false); }}
        />
      )}
    </div>
  );
}
