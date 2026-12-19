import { norm } from "./athlete-view";
import { parseExtras } from "./extras";
import type { Workout } from "./types";

/**
 * Como a ficha do treino, a tela do treino e o relatorio contam o que foi feito:
 * um bloco por tipo (Musculação, Peso, Outros treinos, Core, Cardio, Nota), e em cada
 * bloco o TITULO (nome do aparelho/exercicio) com as linhas por atleta embaixo:
 * "Vânia: 3 séries de 12 com 20 kg". Equipamento nunca vira "Peso" — "Peso" so
 * aparece quando o item e peso mesmo (Pesos, halteres) ou ha carga em kg.
 */
export type DetailLine = { athlete?: string; text: string };
export type DetailItem = { title: string; lines: DetailLine[] };
export type DetailBlock = { label: string; summary?: string; items: DetailItem[]; note?: string };

const kgText = (kg: number) => `${String(Number(kg.toFixed(2))).replace(".", ",")} kg`;

/** "3 séries de 12 com 20 kg" (só o que existir). */
export function setsText(sets: number, reps: number, kg?: number): string {
  let out = "";
  if (sets > 0 && reps > 0) out = `${sets} ${sets === 1 ? "série" : "séries"} de ${reps}`;
  else if (reps > 0) out = `${reps} repetições`;
  else if (sets > 0) out = `${sets} ${sets === 1 ? "série" : "séries"}`;
  if (kg && kg > 0) out = out ? `${out} com ${kgText(kg)}` : kgText(kg);
  return out;
}

function addLine(items: DetailItem[], title: string, line: DetailLine) {
  const key = norm(title);
  const found = items.find((i) => norm(i.title) === key);
  if (found) {
    if (line.text || line.athlete) found.lines.push(line);
  } else {
    items.push({ title, lines: line.text || line.athlete ? [line] : [] });
  }
}

const WEIGHT_WORD = /\bpesos?\b|halter|anilha|kettlebell/i;

/** Aparelhos listados nas notas ("Aparelhos: a, b") — só vale quando o texto começa com esse cabeçalho. */
function noteMachineNames(notes: string): string[] | null {
  const m = notes.trim().match(/^aparelhos:\s*([\s\S]*)$/i);
  if (!m) return null;
  return m[1]
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function workoutBlocks(w: Workout): DetailBlock[] {
  const blocks: DetailBlock[] = [];

  // Musculação: aparelhos (título) com a série x repetição do treino e a carga de cada atleta.
  const names = noteMachineNames(w.notes ?? "");
  const loads = w.machineLoads ?? [];
  const machineItems: DetailItem[] = [];
  const all = [...new Map([...loads.map((m) => m.name), ...(names ?? [])].map((n) => [norm(n), n])).values()];
  for (const name of all) {
    const m = loads.find((l) => norm(l.name) === norm(name));
    // cada atleta pode ter as suas séries/repetições/peso; sem isso vale o do treino
    const mine = (m?.loads ?? []).filter((l) => l.kg > 0 || l.sets || l.reps);
    if (mine.length === 0) addLine(machineItems, name, { text: setsText(w.sets, w.reps) });
    else
      for (const l of mine)
        addLine(machineItems, name, { athlete: l.athlete, text: setsText(l.sets ?? w.sets, l.reps ?? w.reps, l.kg) });
  }
  if (w.machines || machineItems.length > 0) {
    blocks.push({
      label: "Musculação",
      summary: w.machines ? `${String(w.machines).padStart(2, "0")} aparelhos` : undefined,
      items: machineItems,
    });
  }

  // Outros treinos: "Pesos" (e halteres) viram o bloco Peso; o resto segue em Outros treinos.
  const weightItems: DetailItem[] = [];
  const otherItems: DetailItem[] = [];
  for (const item of parseExtras(w.extras ?? "", w.athletes)) {
    const target = WEIGHT_WORD.test(item.name) ? weightItems : otherItems;
    addLine(target, item.name, { athlete: item.athlete, text: setsText(item.sets, item.reps, item.weight) });
  }
  if (weightItems.length) blocks.push({ label: "Peso", items: weightItems });
  if (otherItems.length) blocks.push({ label: "Outros treinos", items: otherItems });

  const coreItems: DetailItem[] = [];
  for (const r of w.core) {
    if (!r.exercise.trim()) continue;
    addLine(coreItems, r.exercise.trim(), { athlete: r.athlete, text: setsText(r.sets, r.reps, r.weight) });
  }
  if (coreItems.length) blocks.push({ label: "Core", items: coreItems });

  const cardioItems: DetailItem[] = [];
  for (const c of w.cardio) {
    if (!c.kind.trim()) continue;
    const text = `${c.minutes} min${c.weight && c.weight > 0 ? ` com ${kgText(c.weight)}` : ""}`;
    addLine(cardioItems, c.kind.trim(), { athlete: c.athlete, text });
  }
  if (cardioItems.length) blocks.push({ label: "Cardio", items: cardioItems });

  // Nota: só o que sobrou de texto livre (os aparelhos já estão em Musculação).
  const rest = names !== null ? "" : (w.notes ?? "").trim();
  if (rest) blocks.push({ label: "Nota", items: [], note: rest });
  return blocks;
}

/** O mesmo conteúdo em texto simples, uma linha por item (relatório, exportações). */
export function blockLines(block: DetailBlock): string[] {
  if (block.note) return [block.note];
  return block.items.map((item) => {
    const parts = item.lines.map((l) => (l.athlete ? `${l.athlete}: ${l.text}`.replace(/: $/, "") : l.text)).filter(Boolean);
    return parts.length ? `${item.title} — ${parts.join(" · ")}` : item.title;
  });
}
