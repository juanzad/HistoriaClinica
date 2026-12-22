import { MedicalEvent } from '../types';
import { safeFormatDate } from './dateHelper';

/**
 * Hitos de la historia: eventos que el paciente marcó como "destacados"
 * (p. ej. las cirugías). Las fechas salen de sus propios datos, nunca del código.
 */
export interface Milestone {
  id: string;
  date: string;   // YYYY-MM-DD
  label: string;  // "1.ª cirugía", "2.ª cirugía", o el título del evento si no es cirugía
  title: string;
}

export function getMilestones(events: MedicalEvent[]): Milestone[] {
  const marked = events
    .filter((e) => e.milestone && /^\d{4}-\d{2}-\d{2}/.test(e.date))
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  let surgeries = 0;
  return marked.map((e) => ({
    id: e.id,
    date: e.date.slice(0, 10),
    title: e.title,
    label: e.type === 'Cirugía' ? `${++surgeries}.ª cirugía` : e.title,
  }));
}

function parts(date: string): [number, number, number] {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  return [y, m, d];
}

/** Distancia legible entre dos fechas YYYY-MM-DD (de "from" a "to", to >= from). */
export function formatDistance(from: string, to: string): string {
  const [y1, m1, d1] = parts(from);
  const [y2, m2, d2] = parts(to);
  let months = (y2 - y1) * 12 + (m2 - m1);
  if (d2 < d1) months -= 1;
  if (months < 1) {
    const days = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
    if (days === 0) return 'el mismo día';
    return days === 1 ? '1 día' : `${days} días`;
  }
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const mTxt = rest === 1 ? '1 mes' : `${rest} meses`;
  if (years === 0) return mTxt;
  const yTxt = years === 1 ? '1 año' : `${years} años`;
  return rest === 0 ? yTxt : `${yTxt} y ${mTxt}`;
}

export type MilestonePhase = 'antes' | 'hito' | 'despues';

export interface MilestoneContext {
  phase: MilestonePhase;
  /** Etiqueta corta para la fila, p. ej. "3 meses después de la 2.ª cirugía". */
  short: string;
  /** Relación con cada hito, para el detalle del evento. */
  details: string[];
  /** Índice del último hito anterior o igual (−1 si es anterior a todos). */
  index: number;
}

export function milestoneContext(event: MedicalEvent, milestones: Milestone[]): MilestoneContext | null {
  if (milestones.length === 0 || !/^\d{4}-\d{2}-\d{2}/.test(event.date)) return null;
  const date = event.date.slice(0, 10);

  const own = milestones.findIndex((m) => m.id === event.id);
  let index = -1;
  milestones.forEach((m, i) => { if (m.date <= date) index = i; });

  const details = milestones
    .filter((m) => m.id !== event.id)
    .map((m) => {
      const when = safeFormatDate(m.date);
      if (m.date === date) return `El mismo día que la ${m.label} (${when})`;
      return m.date < date
        ? `${capitalize(formatDistance(m.date, date))} después de la ${m.label} (${when})`
        : `${capitalize(formatDistance(date, m.date))} antes de la ${m.label} (${when})`;
    });

  if (own >= 0) {
    return { phase: 'hito', short: milestones[own].label, details, index: own };
  }
  if (index === -1) {
    return { phase: 'antes', short: `Antes de la ${milestones[0].label}`, details, index };
  }
  const m = milestones[index];
  const dist = formatDistance(m.date, date);
  const short = dist === 'el mismo día' ? `Mismo día que la ${m.label}` : `${capitalize(dist)} después de la ${m.label}`;
  return { phase: 'despues', short, details, index };
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
