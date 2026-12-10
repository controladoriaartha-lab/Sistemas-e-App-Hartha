import { createBlankWorkout } from "@/store/workouts";
import type { Workout } from "./types";

const STORAGE_KEY = "forja-novo-draft-v1";

/**
 * Timers da tela: cronometro do treino (inclui o descanso) e contagem regressiva do
 * descanso. `restUsedMs`/`restStartedAt` somam o descanso realmente usado (vai para o
 * treino como restMin). Os campos phase/trainMs/restMs so existem em rascunhos
 * salvos pela versao anterior do timer (sao convertidos ao abrir).
 */
export type NovoTimers = {
  timerRunning?: boolean;
  timerStart?: number | null;
  timerFinalMs?: number | null;
  restSeconds?: number;
  restRunning?: boolean;
  restEndAt?: number | null;
  restStartedAt?: number | null;
  restUsedMs?: number;
  /** Tempo anterior do cronômetro, para o botão "voltar ao tempo anterior". */
  prevMs?: number;
  prevRestMs?: number;
  phase?: "idle" | "train" | "rest";
  phaseStart?: number | null;
  trainMs?: number;
  restMs?: number;
};

export type NovoSnapshot = { workout: Workout; timers: NovoTimers };

function isSnapshot(value: unknown): value is NovoSnapshot {
  const s = value as NovoSnapshot | null;
  return Boolean(
    s &&
      typeof s === "object" &&
      s.workout &&
      typeof s.workout.id === "string" &&
      typeof s.workout.date === "string" &&
      Array.isArray(s.workout.athletes) &&
      Array.isArray(s.workout.core) &&
      Array.isArray(s.workout.cardio) &&
      s.timers &&
      typeof s.timers === "object",
  );
}

/** Descanso que terminou enquanto o app estava fechado: soma o usado e volta parado, sem apitar atrasado. */
function settleRest(timers: NovoTimers) {
  const { restRunning, restEndAt, restStartedAt } = timers;
  if (!restRunning || (restEndAt && restEndAt > Date.now())) return;
  if (restEndAt && restStartedAt) {
    timers.restUsedMs = (timers.restUsedMs ?? 0) + Math.max(0, restEndAt - restStartedAt);
  }
  timers.restRunning = false;
  timers.restEndAt = null;
  timers.restStartedAt = null;
}

/** Rascunho da tela "Novo treino" salvo no aparelho, ou null se não houver. */
export function loadNovoDraft(): NovoSnapshot | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isSnapshot(parsed)) return null;
    settleRest(parsed.timers);
    return parsed;
  } catch {
    return null;
  }
}

export function hasNovoDraft(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function saveNovoDraft(snapshot: NovoSnapshot): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Sem espaço / navegação privada: o rascunho só não sobrevive a fechar o app.
  }
}

export function clearNovoDraft(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // nada a limpar
  }
}

// ---- edição em andamento --------------------------------------------------

const EDIT_KEY = "forja-edit-draft-v1";

/** JSON com chaves em ordem, para comparar o treino mesmo depois de vir da nuvem. */
function fingerprint(value: unknown): string {
  return JSON.stringify(value, (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

/** Id do treino que ficou aberto em edição, ou null. */
export function editDraftId(): string | null {
  try {
    const raw = localStorage.getItem(EDIT_KEY);
    const parsed = raw ? (JSON.parse(raw) as { snapshot?: unknown }) : null;
    return isSnapshot(parsed?.snapshot) ? parsed.snapshot.workout.id : null;
  } catch {
    return null;
  }
}

/** Rascunho de edição deste treino; null se o treino salvo mudou desde então. */
export function loadEditDraft(current: Workout): NovoSnapshot | null {
  try {
    const raw = localStorage.getItem(EDIT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { base?: string; snapshot?: unknown };
    if (!isSnapshot(parsed.snapshot) || parsed.snapshot.workout.id !== current.id) return null;
    if (parsed.base !== fingerprint(current)) return null;
    settleRest(parsed.snapshot.timers);
    return parsed.snapshot;
  } catch {
    return null;
  }
}

export function saveEditDraft(current: Workout, snapshot: NovoSnapshot): void {
  try {
    localStorage.setItem(EDIT_KEY, JSON.stringify({ base: fingerprint(current), snapshot }));
  } catch {
    // Sem espaço / navegação privada: só não sobrevive a fechar o app.
  }
}

export function clearEditDraft(): void {
  try {
    localStorage.removeItem(EDIT_KEY);
  } catch {
    // nada a limpar
  }
}

/** Nada foi digitado nem cronometrado: não há o que proteger. */
export function isPristineNovo(snapshot: NovoSnapshot): boolean {
  const blank = createBlankWorkout();
  const strip = (w: Workout) => JSON.stringify({ ...w, id: "", date: "", createdAt: "" });
  const t = snapshot.timers;
  const timerUntouched =
    (!t.phase || t.phase === "idle") &&
    !t.trainMs &&
    !t.restMs &&
    !t.timerRunning &&
    (t.timerFinalMs === null || t.timerFinalMs === undefined);
  return strip(snapshot.workout) === strip(blank) && timerUntouched;
}
