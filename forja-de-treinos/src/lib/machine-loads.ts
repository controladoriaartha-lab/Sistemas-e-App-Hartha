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

export type LoadFields = { kg?: number; sets?: number; reps?: number };

/**
 * Define peso (kg), séries e/ou repetições de um atleta num aparelho; o que não for
 * passado fica como estava. Só some a linha do atleta quando não sobra nada nela.
 */
export function patchLoad(list: MachineLoad[] | undefined, name: string, athlete: string, fields: LoadFields): MachineLoad[] {
  const base = (list ?? []).map((m) => ({ ...m, loads: [...m.loads] }));
  let item = base.find((m) => keyOf(m.name) === keyOf(name));
  if (!item) {
    item = { name, loads: [] };
    base.push(item);
  }
  const current = item.loads.find((l) => norm(l.athlete) === norm(athlete));
  const next = {
    athlete,
    kg: fields.kg ?? current?.kg ?? 0,
    sets: fields.sets ?? current?.sets,
    reps: fields.reps ?? current?.reps,
  };
  item.loads = item.loads.filter((l) => norm(l.athlete) !== norm(athlete));
  if (next.kg > 0 || next.sets || next.reps) {
    item.loads.push({ athlete, kg: next.kg, ...(next.sets ? { sets: next.sets } : {}), ...(next.reps ? { reps: next.reps } : {}) });
  }
  // o aparelho continua na lista mesmo sem peso (so some se for excluido)
  return base;
}

/** Define a carga de um atleta num aparelho (0 ou menos remove so essa carga). */
export function setLoad(list: MachineLoad[] | undefined, name: string, athlete: string, kg: number): MachineLoad[] {
  return patchLoad(list, name, athlete, { kg: Math.max(0, kg) });
}

export function getLoadEntry(list: MachineLoad[] | undefined, name: string, athlete: string) {
  const item = (list ?? []).find((m) => keyOf(m.name) === keyOf(name));
  return item?.loads.find((l) => norm(l.athlete) === norm(athlete));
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

/** Atleta tirado deste aparelho? */
export function isSkipped(list: MachineLoad[] | undefined, name: string, athlete: string): boolean {
  const item = (list ?? []).find((m) => keyOf(m.name) === keyOf(name));
  return (item?.skip ?? []).some((a) => norm(a) === norm(athlete));
}

/** Tira (ou devolve) um atleta de um aparelho; ao tirar, a carga dele naquele aparelho sai junto. */
export function setSkipped(list: MachineLoad[] | undefined, name: string, athlete: string, skipped: boolean): MachineLoad[] {
  return (list ?? []).map((m) => {
    if (keyOf(m.name) !== keyOf(name)) return m;
    const others = (m.skip ?? []).filter((a) => norm(a) !== norm(athlete));
    return {
      ...m,
      loads: skipped ? m.loads.filter((l) => norm(l.athlete) !== norm(athlete)) : m.loads,
      skip: skipped ? [...others, athlete] : others,
    };
  });
}

/** Leva o aparelho para o fim da lista (na tela, o fim aparece em cima). */
export function touchMachines(list: MachineLoad[] | undefined, names: string[]): MachineLoad[] {
  let base = addMachines(list, names);
  for (const raw of names) {
    const item = base.find((m) => keyOf(m.name) === keyOf(raw));
    if (item) base = [...base.filter((m) => m !== item), item];
  }
  return base;
}

/** Ao salvar: tira cargas de atletas que nao estao no treino e zeradas (os aparelhos ficam). */
export function pruneLoads(list: MachineLoad[] | undefined, athletes: string[]): MachineLoad[] {
  return (list ?? []).map((m) => ({
    ...m,
    loads: m.loads.filter((l) => (l.kg > 0 || !!l.sets || !!l.reps) && (athletes.length === 0 || athletes.some((a) => norm(a) === norm(l.athlete)))),
  }));
}

/** "abdução quadril: Geovanil 20 kg · Vânia 15 kg" para mostrar no cartao. */
export function describeLoad(m: MachineLoad): string {
  return m.loads
    .map((l) => `${l.athlete} ${String(l.kg).replace(".", ",")} kg`)
    .join(" · ");
}
