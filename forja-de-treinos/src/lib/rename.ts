import { norm } from "@/lib/athlete-view";
import { formatExtras, parseExtras } from "@/lib/extras";
import { formatFocusParts, workoutFocusParts, type Workout } from "@/lib/types";

/**
 * Trocas de nome em um treino (corrigir um atleta, um tipo de "Outros treinos"
 * ou um tipo de cardio). Cada funcao devolve o mesmo objeto quando nada muda,
 * para dar para contar quantos treinos mudaram.
 */
const sameAthlete = (a: string | undefined, b: string) => !!a && norm(a) === norm(b);
const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function renameAthleteIn<T extends Workout>(w: T, from: string, to: string): T {
  let changed = false;
  const swap = (a: string) => {
    if (!sameAthlete(a, from)) return a;
    changed = true;
    return to;
  };
  const athletes = Array.from(new Set(w.athletes.map(swap)));

  let extras = w.extras;
  const items = parseExtras(w.extras, w.athletes);
  if (items.some((i) => sameAthlete(i.athlete, from))) {
    extras = formatExtras(items.map((i) => (sameAthlete(i.athlete, from) ? { ...i, athlete: to } : i)));
    changed = true;
  }

  let focusLabel = w.focusLabel;
  const parts = workoutFocusParts(w);
  if (parts.some((p) => p.athletes?.some((a) => sameAthlete(a, from)))) {
    focusLabel = formatFocusParts(
      parts.map((p) => ({
        ...p,
        athletes: p.athletes ? Array.from(new Set(p.athletes.map((a) => (sameAthlete(a, from) ? to : a)))) : null,
      })),
    );
    changed = true;
  }

  const machineLoads = w.machineLoads?.map((m) => ({ ...m, loads: m.loads.map((l) => ({ ...l, athlete: swap(l.athlete) })), ...(m.skip ? { skip: m.skip.map(swap) } : {}) }));
  const core = w.core.map((r) => (sameAthlete(r.athlete, from) ? { ...r, athlete: swap(r.athlete as string) } : r));
  const cardio = w.cardio.map((r) => (sameAthlete(r.athlete, from) ? { ...r, athlete: swap(r.athlete as string) } : r));

  if (!changed) return w;
  return { ...w, athletes, extras, focusLabel, machineLoads, core, cardio };
}

export function renameExtraIn<T extends Workout>(w: T, from: string, to: string): T {
  const items = parseExtras(w.extras, w.athletes);
  if (!items.some((i) => sameText(i.name, from))) return w;
  return { ...w, extras: formatExtras(items.map((i) => (sameText(i.name, from) ? { ...i, name: to } : i))) };
}

export function renameCardioIn<T extends Workout>(w: T, from: string, to: string): T {
  if (!w.cardio.some((r) => sameText(r.kind, from))) return w;
  return { ...w, cardio: w.cardio.map((r) => (sameText(r.kind, from) ? { ...r, kind: to } : r)) };
}
