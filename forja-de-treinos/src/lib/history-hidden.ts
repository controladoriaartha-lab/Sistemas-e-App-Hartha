import { useSyncExternalStore } from "react";
import { currentUserId, supabase } from "@/lib/cloud";

/**
 * Itens tirados da lista de historico ("Aparelhos e notas" e cardio). Esconder
 * um item so o tira das sugestoes: os treinos ja salvos continuam com ele e ele
 * segue valendo nas tabelas e graficos. Escrever o item de novo e salvar o treino
 * o traz de volta. Fica na tabela public.hidden_history (nuvem, so do dono) e em
 * cache no aparelho, entao tambem funciona sem internet.
 */
export type HistoryKind = "notes" | "cardio";

type Row = { id: string; kind: HistoryKind; label: string };

const KEY = "forja-hidden-history-v1";
const PENDING_KEY = "forja-hidden-history-del-v1";

const idOf = (kind: HistoryKind, label: string) => `${kind}:${label.trim().toLowerCase()}`;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "null");
    return raw ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // sem espaco: segue so em memoria
  }
}

let rows: Row[] = [];
let loaded = false;
const listeners = new Set<() => void>();

function ensureLoaded() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  const cached = readJson<Row[]>(KEY, []);
  rows = Array.isArray(cached) ? cached : [];
}

function commit(next: Row[]) {
  rows = next;
  writeJson(KEY, rows);
  snapshotCache.clear();
  listeners.forEach((l) => l());
}

if (typeof window !== "undefined") ensureLoaded();

/** Le da nuvem (e reenvia o que ficou pendente). Chamado ao entrar no app. */
export async function loadHiddenHistory(): Promise<void> {
  ensureLoaded();
  if (!currentUserId()) return;
  let pendingDel = readJson<string[]>(PENDING_KEY, []);
  if (pendingDel.length > 0) {
    const { error } = await supabase.from("hidden_history").delete().in("id", pendingDel);
    if (!error) {
      pendingDel = [];
      writeJson(PENDING_KEY, []);
    }
  }
  const { data, error } = await supabase.from("hidden_history").select("id,kind,label").limit(5000);
  if (error) return;
  const remote = (data as Row[]).filter((r) => !pendingDel.includes(r.id));
  const remoteIds = new Set(remote.map((r) => r.id));
  const localOnly = rows.filter((r) => !remoteIds.has(r.id) && !pendingDel.includes(r.id));
  if (localOnly.length > 0) {
    await supabase.from("hidden_history").upsert(localOnly, { onConflict: "owner_id,id" });
  }
  commit([...remote, ...localOnly]);
}

/** Tira o item da lista de historico (os treinos salvos nao mudam). */
export async function hideHistory(kind: HistoryKind, label: string): Promise<boolean> {
  ensureLoaded();
  const row: Row = { id: idOf(kind, label), kind, label: label.trim() };
  if (!row.label) return true;
  commit([...rows.filter((r) => r.id !== row.id), row]);
  if (!currentUserId()) return false;
  const { error } = await supabase.from("hidden_history").upsert(row, { onConflict: "owner_id,id" });
  return !error;
}

/** Traz de volta itens que o usuario escreveu de novo (chamado ao salvar o treino). */
export async function unhideHistory(kind: HistoryKind, labels: string[]): Promise<void> {
  ensureLoaded();
  const ids = labels.map((l) => idOf(kind, l)).filter((id) => rows.some((r) => r.id === id));
  if (ids.length === 0) return;
  commit(rows.filter((r) => !ids.includes(r.id)));
  const queue = () => writeJson(PENDING_KEY, [...new Set([...readJson<string[]>(PENDING_KEY, []), ...ids])]);
  if (!currentUserId()) {
    queue();
    return;
  }
  const { error } = await supabase.from("hidden_history").delete().in("id", ids);
  if (error) queue();
}

const snapshotCache = new Map<HistoryKind, Set<string>>();

function snapshotFor(kind: HistoryKind): Set<string> {
  ensureLoaded();
  let set = snapshotCache.get(kind);
  if (!set) {
    set = new Set(rows.filter((r) => r.kind === kind).map((r) => r.label.toLowerCase()));
    snapshotCache.set(kind, set);
  }
  return set;
}

const EMPTY = new Set<string>();

/** Itens escondidos de um tipo, em minusculas. */
export function useHiddenHistory(kind: HistoryKind): Set<string> {
  return useSyncExternalStore(
    (cb) => {
      ensureLoaded();
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => snapshotFor(kind),
    () => EMPTY,
  );
}
