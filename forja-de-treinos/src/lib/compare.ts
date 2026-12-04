import { addDays, addMonths, endOfMonth, format, getDaysInMonth, startOfMonth, startOfWeek } from "date-fns";
import { ptBR } from "date-fns/locale";
import { norm, sameAthlete } from "./athlete-view";
import { parseExtras } from "./extras";
import { parseDate } from "./format";
import { DEFAULT_ATHLETES, type Workout } from "./types";

/**
 * Dados dos graficos de comparacao de evolucao: Geovanil x Vania por mes,
 * evolucao de carga (kg) por atleta e mes atual x mes anterior. Tudo puro e
 * sem React, para o Painel e o PDF usarem exatamente os mesmos numeros.
 */

export type CompareMetric = "sessoes" | "minutos" | "core";

export const COMPARE_METRICS: { value: CompareMetric; label: string; unit: string }[] = [
  { value: "sessoes", label: "Sessões", unit: "sessões" },
  { value: "minutos", label: "Minutos", unit: "min" },
  { value: "core", label: "Core", unit: "reps" },
];

const MAX_ATHLETES = 4;

function monthLabel(date: Date) {
  return format(date, "MMM", { locale: ptBR }).replace(".", "");
}

/** Data de referencia: o treino mais recente (assim um recorte no passado compara os meses dele). */
export function referenceDate(workouts: Workout[]): Date {
  const last = workouts.reduce((max, w) => (w.date > max ? w.date : max), "");
  return last ? parseDate(last) : new Date();
}

/** Atletas que aparecem nos treinos, do que mais treinou para o que menos treinou. */
export function athletesIn(workouts: Workout[]): string[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const w of workouts) {
    for (const raw of w.athletes) {
      const name = raw.trim();
      if (!name) continue;
      const key = norm(name);
      const cur = counts.get(key);
      if (cur) cur.count += 1;
      else counts.set(key, { name, count: 1 });
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "pt-BR"))
    .slice(0, MAX_ATHLETES)
    .map((a) => a.name);
}

function coreRepsOf(w: Workout, athlete: string) {
  return w.core.reduce((sum, row) => {
    if (row.athlete && !sameAthlete(row.athlete.trim(), athlete)) return sum;
    return sum + row.sets * row.reps;
  }, 0);
}

function valueFor(w: Workout, athlete: string, metric: CompareMetric) {
  if (metric === "sessoes") return 1;
  if (metric === "minutos") return w.durationMin;
  return coreRepsOf(w, athlete);
}

export type MonthlyRow = { key: string; label: string } & Record<string, number | string>;

/** Ultimos `months` meses (ate o mes de `ref`), uma coluna por atleta. */
export function athleteMonthly(
  workouts: Workout[],
  metric: CompareMetric,
  ref: Date,
  months = 6,
): { rows: MonthlyRow[]; athletes: string[] } {
  const athletes = athletesIn(workouts);
  const rows: MonthlyRow[] = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const start = startOfMonth(addMonths(ref, -i));
    const key = format(start, "yyyy-MM");
    const row: MonthlyRow = { key, label: monthLabel(start) };
    for (const athlete of athletes) {
      row[athlete] = workouts
        .filter((w) => w.date.startsWith(key) && w.athletes.some((a) => sameAthlete(a.trim(), athlete)))
        .reduce((sum, w) => sum + valueFor(w, athlete, metric), 0);
    }
    rows.push(row);
  }
  return { rows, athletes };
}

// ───────────────────────── evolucao de carga (kg) ─────────────────────────

/** Atleta citado num trecho de texto (nome inteiro, sem acento/caixa). */
function athleteInText(text: string, known: string[]): string | undefined {
  const hay = norm(text);
  for (const name of known) {
    const needle = norm(name.trim());
    if (!needle) continue;
    const idx = hay.indexOf(needle);
    if (idx === -1) continue;
    const before = hay[idx - 1];
    const after = hay[idx + needle.length];
    if ((before && /[a-z0-9]/.test(before)) || (after && /[a-z0-9]/.test(after))) continue;
    return name;
  }
  return undefined;
}

/**
 * Carga em kg por atleta lida das Notas e dos Grupos do treino
 * ("Pesos: Vânia 5kg, Geovanil 12kg"). Vale a maior carga citada por atleta;
 * um "12kg" sem nome so conta quando o treino e de um atleta so.
 */
export function workoutLoads(w: Workout): Map<string, number> {
  const known = [...new Set([...w.athletes.map((a) => a.trim()), ...DEFAULT_ATHLETES])].filter(Boolean);
  const out = new Map<string, number>();
  const text = [w.notes, ...w.muscleGroups].join("\n");
  for (const segment of text.split(/[\n,;]+/)) {
    const values = [...segment.matchAll(/(\d+(?:[.,]\d+)?)\s*kg\b/gi)].map((m) =>
      Number(m[1].replace(",", ".")),
    );
    if (values.length === 0) continue;
    const kg = Math.max(...values);
    const named = athleteInText(segment, known);
    const owner = named ?? (w.athletes.length === 1 ? w.athletes[0].trim() : undefined);
    if (!owner) continue;
    out.set(owner, Math.max(out.get(owner) ?? 0, kg));
  }
  // Peso por aparelho (linhas de "Aparelhos e notas"): vale a maior carga de cada atleta.
  for (const m of w.machineLoads ?? []) {
    for (const l of m.loads) {
      const owner = l.athlete.trim();
      if (owner && l.kg > 0) out.set(owner, Math.max(out.get(owner) ?? 0, l.kg));
    }
  }
  // Peso digitado em "Outros treinos": vale para o atleta da linha ou, sem atleta, para todos do treino.
  for (const item of parseExtras(w.extras, w.athletes)) {
    if (!item.weight || item.weight <= 0) continue;
    const owners = item.athlete ? [item.athlete.trim()] : w.athletes.map((a) => a.trim());
    for (const owner of owners) {
      if (owner) out.set(owner, Math.max(out.get(owner) ?? 0, item.weight));
    }
  }
  return out;
}

export type LoadRow = { date: string; label: string } & Record<string, number | string | null>;

export function loadProgress(workouts: Workout[]): { rows: LoadRow[]; athletes: string[] } {
  const asc = [...workouts].sort((a, b) => a.date.localeCompare(b.date));
  const byDate = new Map<string, Map<string, number>>();
  const canonical = new Map<string, string>();
  for (const w of asc) {
    for (const [owner, kg] of workoutLoads(w)) {
      const key = norm(owner);
      if (!canonical.has(key)) canonical.set(key, owner);
      const day = byDate.get(w.date) ?? new Map<string, number>();
      day.set(key, Math.max(day.get(key) ?? 0, kg));
      byDate.set(w.date, day);
    }
  }
  const order = athletesIn(workouts).filter((name) => canonical.has(norm(name)));
  const athletes = order.length > 0 ? order : [...canonical.values()].slice(0, MAX_ATHLETES);
  const rows: LoadRow[] = [...byDate.entries()].map(([date, day]) => {
    const row: LoadRow = { date, label: format(parseDate(date), "d/M") };
    for (const athlete of athletes) row[athlete] = day.get(norm(athlete)) ?? null;
    return row;
  });
  return { rows, athletes };
}

// ───────────────────────── mes atual x mes anterior ─────────────────────────

export type MonthCompareRow = {
  key: string;
  label: string;
  unit: string;
  current: number;
  previous: number;
};

export function monthVsPrevious(workouts: Workout[], ref: Date) {
  const curStart = startOfMonth(ref);
  const prevStart = startOfMonth(addMonths(ref, -1));
  const curKey = format(curStart, "yyyy-MM");
  const prevKey = format(prevStart, "yyyy-MM");
  const inMonth = (key: string) => workouts.filter((w) => w.date.startsWith(key));
  const cur = inMonth(curKey);
  const prev = inMonth(prevKey);
  const totals = (list: Workout[]) => ({
    sessoes: list.length,
    minutos: list.reduce((s, w) => s + w.durationMin, 0),
    cardio: list.reduce((s, w) => s + w.cardio.reduce((c, r) => c + r.minutes, 0), 0),
    core: list.reduce((s, w) => s + w.core.reduce((c, r) => c + r.sets * r.reps, 0), 0),
  });
  const a = totals(cur);
  const b = totals(prev);
  const rows: MonthCompareRow[] = [
    { key: "sessoes", label: "Sessões", unit: "", current: a.sessoes, previous: b.sessoes },
    { key: "minutos", label: "Minutos", unit: "min", current: a.minutos, previous: b.minutos },
    { key: "cardio", label: "Cardio", unit: "min", current: a.cardio, previous: b.cardio },
    { key: "core", label: "Core", unit: "reps", current: a.core, previous: b.core },
  ];

  // Minutos acumulados dia a dia: o mes atual so ate o dia de referencia.
  const daysCur = getDaysInMonth(curStart);
  const daysPrev = getDaysInMonth(prevStart);
  const refDay = ref.getDate();
  const perDay = (list: Workout[], days: number) => {
    const arr = Array.from({ length: days + 1 }, () => 0);
    for (const w of list) arr[Number(w.date.slice(8, 10))] += w.durationMin;
    return arr;
  };
  const curDay = perDay(cur, daysCur);
  const prevDay = perDay(prev, daysPrev);
  const cumulative: { day: number; current: number | null; previous: number | null }[] = [];
  let accCur = 0;
  let accPrev = 0;
  for (let d = 1; d <= Math.max(daysCur, daysPrev); d += 1) {
    if (d <= daysCur && d <= refDay) accCur += curDay[d];
    if (d <= daysPrev) accPrev += prevDay[d];
    cumulative.push({
      day: d,
      current: d <= daysCur && d <= refDay ? accCur : null,
      previous: d <= daysPrev ? accPrev : null,
    });
  }

  return {
    currentLabel: format(curStart, "MMMM", { locale: ptBR }),
    previousLabel: format(prevStart, "MMMM", { locale: ptBR }),
    hasPrevious: prev.length > 0,
    rows,
    cumulative,
    endOfCurrent: format(endOfMonth(curStart), "d"),
  };
}

// ───────────────────────── core por semana e por exercicio ─────────────────────────

/** Nome do exercicio de core sem series/repeticoes soltas ("Abdominal  (3x20" -> "Abdominal"). */
export function coreExerciseLabel(raw: string): string {
  const cleaned = raw
    .replace(/\(.*?\)/g, " ")
    .replace(/\(.*$/, " ")
    .replace(/\[.*?\]/g, " ")
    .replace(/\d+\s*[x×]\s*\d+/gi, " ")
    .replace(/\d+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "Core";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase();
}

/** Repeticoes de core (series x repeticoes) por exercicio, do que mais teve para o que menos teve. */
export function coreByExercise(workouts: Workout[]): { exercise: string; reps: number }[] {
  const map = new Map<string, number>();
  for (const w of workouts) {
    for (const row of w.core) {
      if (!row.exercise.trim() || row.sets * row.reps <= 0) continue;
      const key = coreExerciseLabel(row.exercise);
      map.set(key, (map.get(key) ?? 0) + row.sets * row.reps);
    }
  }
  return [...map.entries()]
    .map(([exercise, reps]) => ({ exercise, reps }))
    .sort((a, b) => b.reps - a.reps || a.exercise.localeCompare(b.exercise, "pt-BR"));
}

export type CoreWeekly = {
  rows: { start: string; label: string; reps: number }[];
  total: number;
  first: number;
  last: number;
  peak: number;
  peakLabel: string;
  onlyAbdominal: number;
};

/**
 * Repeticoes de core semana a semana (segunda a domingo), da primeira semana com
 * core ate a ultima, com as semanas sem core valendo 0. Devolve null com menos de
 * duas semanas, quando ainda nao ha evolucao para mostrar.
 */
export function coreWeekly(workouts: Workout[], maxWeeks = 26): CoreWeekly | null {
  const perWeek = new Map<string, number>();
  for (const w of workouts) {
    const reps = w.core.reduce((s, r) => s + (r.exercise.trim() ? r.sets * r.reps : 0), 0);
    if (reps <= 0) continue;
    const key = format(startOfWeek(parseDate(w.date), { weekStartsOn: 1 }), "yyyy-MM-dd");
    perWeek.set(key, (perWeek.get(key) ?? 0) + reps);
  }
  if (perWeek.size === 0) return null;
  const keys = [...perWeek.keys()].sort();
  let cursor = parseDate(keys[0]);
  const end = parseDate(keys[keys.length - 1]);
  let rows: CoreWeekly["rows"] = [];
  while (cursor <= end) {
    const start = format(cursor, "yyyy-MM-dd");
    rows.push({ start, label: format(cursor, "d/M"), reps: perWeek.get(start) ?? 0 });
    cursor = addDays(cursor, 7);
  }
  rows = rows.slice(-maxWeeks);
  if (rows.length < 2) return null;
  const peakRow = rows.reduce((best, r) => (r.reps > best.reps ? r : best), rows[0]);
  const onlyAbdominal = coreByExercise(workouts).find((e) => e.exercise === "Abdominal")?.reps ?? 0;
  return {
    rows,
    total: rows.reduce((s, r) => s + r.reps, 0),
    first: rows[0].reps,
    last: rows[rows.length - 1].reps,
    peak: peakRow.reps,
    peakLabel: peakRow.label,
    onlyAbdominal,
  };
}

// ───────────────────────── carga por aparelho ─────────────────────────

export type MachineSummary = { name: string; count: number };

/** Aparelhos com carga registrada, do mais usado para o menos usado. */
export function machinesWithLoads(workouts: Workout[]): MachineSummary[] {
  const map = new Map<string, MachineSummary>();
  for (const w of workouts) {
    for (const m of w.machineLoads ?? []) {
      if (!m.loads.some((l) => l.kg > 0)) continue;
      const key = m.name.trim().toLowerCase();
      const cur = map.get(key) ?? { name: m.name.trim(), count: 0 };
      cur.count += 1;
      map.set(key, cur);
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "pt-BR"));
}

export type MachineSeries = {
  rows: ({ date: string; label: string } & Record<string, number | string | null>)[];
  athletes: string[];
  /** ultimo peso e variacao em relacao ao registro anterior, por atleta */
  latest: { athlete: string; kg: number; delta: number | null }[];
};

/** Peso de um aparelho ao longo das sessoes (as ultimas `max`), uma coluna por atleta. */
export function machineSeries(workouts: Workout[], machine: string, max = 10): MachineSeries {
  const key = machine.trim().toLowerCase();
  const names = new Map<string, string>();
  const byDate = new Map<string, Map<string, number>>();
  for (const w of [...workouts].sort((a, b) => a.date.localeCompare(b.date))) {
    for (const m of w.machineLoads ?? []) {
      if (m.name.trim().toLowerCase() !== key) continue;
      for (const l of m.loads) {
        if (!(l.kg > 0)) continue;
        const k = norm(l.athlete);
        if (!names.has(k)) names.set(k, l.athlete.trim());
        const day = byDate.get(w.date) ?? new Map<string, number>();
        day.set(k, Math.max(day.get(k) ?? 0, l.kg));
        byDate.set(w.date, day);
      }
    }
  }
  const all = [...byDate.entries()];
  const shown = all.slice(-max);
  const athletes = [...names.values()];
  const rows = shown.map(([date, day]) => {
    const row: MachineSeries["rows"][number] = { date, label: `${date.slice(8, 10)}/${date.slice(5, 7)}` };
    for (const [k, name] of names) row[name] = day.get(k) ?? null;
    return row;
  });
  const latest = [...names.entries()].map(([k, athlete]) => {
    const values = all.map(([, day]) => day.get(k)).filter((v): v is number => v !== undefined);
    const kg = values[values.length - 1] ?? 0;
    const prev = values.length > 1 ? values[values.length - 2] : null;
    return { athlete, kg, delta: prev === null ? null : Math.round((kg - prev) * 10) / 10 };
  });
  return { rows, athletes, latest };
}

// ───────────────────────── treino x descanso ─────────────────────────

export type RestStats = {
  sessions: number;
  activeMin: number;
  restMin: number;
  restPct: number;
  avgRestMin: number;
  series: { label: string; ativo: number; descanso: number }[];
};

/** Treino x descanso das sessoes que usaram o timer (restMin > 0). Null se nenhuma usou. */
export function restStats(workouts: Workout[]): RestStats | null {
  const used = workouts
    .filter((w) => (w.restMin ?? 0) > 0 && w.durationMin > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (used.length === 0) return null;
  const rest = used.reduce((s, w) => s + Math.min(w.restMin ?? 0, w.durationMin), 0);
  const total = used.reduce((s, w) => s + w.durationMin, 0);
  return {
    sessions: used.length,
    activeMin: total - rest,
    restMin: rest,
    restPct: total > 0 ? Math.round((rest / total) * 100) : 0,
    avgRestMin: Math.round(rest / used.length),
    series: used.slice(-12).map((w) => {
      const r = Math.min(w.restMin ?? 0, w.durationMin);
      return { label: `${w.date.slice(8, 10)}/${w.date.slice(5, 7)}`, ativo: w.durationMin - r, descanso: r };
    }),
  };
}
