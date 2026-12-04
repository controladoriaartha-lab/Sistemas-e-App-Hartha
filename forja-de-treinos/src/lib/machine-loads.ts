import { norm } from "./athlete-view";
import type { MachineLoad } from "./types";

/**
 * Cargas por aparelho: cada aparelho citado em "Aparelhos e notas" ganha uma
 * linha com o peso (kg) usado por cada atleta na sessao. Funcoes puras sobre a
 * lista guardada no treino (machineLoads).
 */
const keyOf = (name: string) => name.trim().toLowerCase();

export function getLoad(list: MachineLoad[] | undefined, name: string, athlete: string): number {
  const item = (list ?? []).find((m) => keyOf(m.name) === keyOf(name));
  return item?.loads.find((l) => norm(l.athlete) === norm(athlete))?.kg ?? 0;
}

/** Define a carga de um atleta num aparelho (0 ou menos remove so essa carga). */
export function setLoad(list: MachineLoad[] | undefined, name: string, athlete: string, kg: number): MachineLoad[] {
  const base = (list ?? []).map((m) => ({ ...m, loads: [...m.loads] }));
  let item = base.find((m) => keyOf(m.name) === keyOf(name));
  if (!item) {
    item = { name, loads: [] };
    base.push(item);
  }
  item.loads = item.loads.filter((l) => norm(l.athlete) !== norm(athlete));
  if (kg > 0) item.loads.push({ athlete, kg });
  // o aparelho continua na lista mesmo sem peso (so some se for excluido)
  return base;
}

export function renameLoad(list: MachineLoad[] | undefined, from: string, to: string): MachineLoad[] {
  return (list ?? []).map((m) => (keyOf(m.name) === keyOf(from) ? { ...m, name: to } : m));
}

export function removeLoad(list: MachineLoad[] | undefined, name: string): MachineLoad[] {
  return (list ?? []).filter((m) => keyOf(m.name) !== keyOf(name));
}

/** Adiciona aparelhos novos (sem peso ainda) a lista, sem repetir. */
export function addMachines(list: MachineLoad[] | undefined, names: string[]): MachineLoad[] {
  const base = (list ?? []).map((m) => ({ ...m, loads: [...m.loads] }));
  for (const raw of names) {
    const name = raw.trim();
    if (name && !base.some((m) => keyOf(m.name) === keyOf(name))) base.push({ name, loads: [] });
  }
  return base;
}

/** Ao salvar: tira cargas de atletas que nao estao no treino e zeradas (os aparelhos ficam). */
export function pruneLoads(list: MachineLoad[] | undefined, athletes: string[]): MachineLoad[] {
  return (list ?? []).map((m) => ({
    ...m,
    loads: m.loads.filter((l) => l.kg > 0 && (athletes.length === 0 || athletes.some((a) => norm(a) === norm(l.athlete)))),
  }));
}

/** "abdução quadril: Geovanil 20 kg · Vânia 15 kg" para mostrar no cartao. */
export function describeLoad(m: MachineLoad): string {
  return m.loads
    .map((l) => `${l.athlete} ${String(l.kg).replace(".", ",")} kg`)
    .join(" · ");
}
