import { formatExtras, parseExtras } from "./extras";
import { DEFAULT_ATHLETES, fociForAthlete, formatFocusParts, type Workout } from "./types";

export function norm(name: string) {
  return name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** Compara nomes sem diferenciar acento, maiusculas e espacos ("Vania" = "Vânia "). */
export function sameAthlete(a: string | undefined, b: string): boolean {
  return !!a && norm(a) === norm(b);
}

/**
 * Visao de um unico atleta: o treino continua o mesmo, mas as linhas de core,
 * cardio e os itens de "Outros treinos" marcados para OUTRO atleta saem (sem
 * atleta marcado vale para todos) e o nome exibido passa a ser so o do
 * atleta filtrado. Assim cartao, painel, relatorio e graficos (Grupo
 * muscular inclusive) nunca somam nem mostram dados de quem nao foi
 * filtrado.
 *
 * Musculação (aparelhos/séries/repetições) e Grupo muscular continuam sendo
 * um numero/texto so por treino, sem marca de atleta — nao ha o que filtrar
 * ali, contam pro treino inteiro (e por tabela, pros dois participantes).
 */
/** Remove o nome de outros atletas do texto livre: trechos que citam outro atleta saem; o nome do atleta filtrado e apagado do trecho. */
function onlyMine(text: string, athlete: string, others: string[]): string {
  const clean = (part: string) => {
    const hay = norm(part);
    if (others.some((o) => o && hay.includes(o))) return "";
    return part.replace(new RegExp(athlete.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "").replace(/\s{2,}/g, " ").trim();
  };
  return text
    .split(/(\n)/)
    .map((line) => (line === "\n" ? line : line.split(/([,;])/).map((seg) => (seg === "," || seg === ";" ? seg : clean(seg))).join("").replace(/^[,;\s]+|[,;\s]+$/g, "").replace(/([,;]\s*){2,}/g, ", ")))
    .join("")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** Tira das notas os aparelhos que o atleta não fez (lixeira do atleta no aparelho). */
function withoutSkipped(text: string, loads: Workout["machineLoads"], athlete: string): string {
  const skipped = new Set(
    (loads ?? []).filter((m) => m.skip?.some((a) => sameAthlete(a, athlete))).map((m) => norm(m.name)),
  );
  if (skipped.size === 0) return text;
  const prefix = /^aparelhos?\s*:\s*/i.exec(text)?.[0] ?? "";
  const rest = text
    .slice(prefix.length)
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter((s) => s && !skipped.has(norm(s)))
    .join(", ");
  return rest ? `${prefix}${rest}` : "";
}

export function forAthlete(list: Workout[], athlete: string): Workout[] {
  return list
    .filter((w) => w.athletes.some((a) => sameAthlete(a, athlete)))
    .map((w) => {
      // Treino com focos por atleta ("Pernas [Geovanil] + Braços [Vânia]"): so os dele.
      const mine = fociForAthlete(w, athlete);
      const others = [...new Set([...w.athletes, ...DEFAULT_ATHLETES])]
        .filter((a) => a.trim() && !sameAthlete(a, athlete))
        .map(norm);
      return {
      ...w,
      focus: mine[0].focus,
      focusLabel: formatFocusParts(mine.map((p) => ({ focus: p.focus, athletes: null }))),
      athletes: [athlete],
      muscleGroups: w.muscleGroups.map((g) => onlyMine(g, athlete, others)).filter(Boolean),
      notes: withoutSkipped(onlyMine(w.notes, athlete, others), w.machineLoads, athlete),
      machineLoads: w.machineLoads
        ?.map((m) => ({ ...m, loads: m.loads.filter((l) => sameAthlete(l.athlete, athlete)) }))
        .filter((m) => m.loads.length > 0),
      core: w.core.filter((r) => !r.athlete || sameAthlete(r.athlete, athlete)),
      cardio: w.cardio.filter((r) => !r.athlete || sameAthlete(r.athlete, athlete)),
      extras: formatExtras(
        parseExtras(w.extras, w.athletes).filter(
          (item) => !item.athlete || sameAthlete(item.athlete, athlete),
        ),
      ),
      };
    });
}
