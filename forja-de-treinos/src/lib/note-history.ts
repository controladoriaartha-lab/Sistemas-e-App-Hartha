import type { Focus } from "@/lib/types";

/**
 * Memoria do historico de "Aparelhos e notas": cada item (aparelho/exercicio)
 * ja usado e em quais focos (pernas, bracos...). Fica gravada no aparelho ao
 * salvar um treino, entao o item continua na lista mesmo que o treino em que
 * ele apareceu seja apagado. Os treinos salvos (que vao para a nuvem) tambem
 * alimentam a lista, em qualquer aparelho.
 */
export type RememberedNote = { label: string; foci: Focus[] };

const KEY = "forja-note-history-v1";

export function readRememberedNotes(): Record<string, RememberedNote> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

export function rememberNotes(items: string[], foci: Focus[]) {
  if (items.length === 0) return;
  const all = readRememberedNotes();
  for (const label of items) {
    const key = label.toLowerCase();
    const cur = all[key] ?? { label, foci: [] };
    all[key] = { label: cur.label, foci: [...new Set([...cur.foci, ...foci])] };
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // sem espaco: a lista segue sendo montada a partir dos treinos salvos
  }
}

// ---- cardio: tipos ja usados (bike, caminhada...) para escolher sem digitar ----

const CARDIO_KEY = "forja-cardio-history-v1";

export const DEFAULT_CARDIO_KINDS = ["Bike", "Caminhada", "Corrida", "Natação", "Esteira", "Elíptico", "Escada"];

export function readRememberedCardio(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(CARDIO_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function rememberCardio(kinds: string[]) {
  const clean = kinds.map((k) => k.trim()).filter(Boolean);
  if (clean.length === 0) return;
  const all = readRememberedCardio();
  const seen = new Set(all.map((k) => k.toLowerCase()));
  for (const k of clean) {
    if (!seen.has(k.toLowerCase())) {
      all.push(k);
      seen.add(k.toLowerCase());
    }
  }
  try {
    localStorage.setItem(CARDIO_KEY, JSON.stringify(all));
  } catch {
    // sem espaco: a lista segue sendo montada a partir dos treinos salvos
  }
}
