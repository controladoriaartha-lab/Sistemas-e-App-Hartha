import { workoutBlocks, type DetailBlock } from "@/lib/workout-lines";
import type { Workout } from "@/lib/types";

/**
 * Ficha do dia, no visual de sempre (rótulo apagado em cima, valor embaixo).
 * Cada aparelho aparece com o próprio nome como rótulo (sem "Peso ·") e, embaixo,
 * uma linha por atleta: "Vânia: 3 séries de 12 com 12,5 kg".
 */
function Row({ label, lines }: { label: string; lines: string[] }) {
  return (
    <div className="flex flex-col">
      <dt className="text-faint">{label}</dt>
      <dd className="min-w-0 whitespace-pre-line text-foreground">{lines.join("\n")}</dd>
    </div>
  );
}

function rowsOf(block: DetailBlock, workout: Workout) {
  const lineText = (athlete: string | undefined, text: string) => (athlete ? `${athlete}: ${text}` : text);
  if (block.note) return [<Row key={block.label} label="Nota" lines={[block.note]} />];
  if (block.label === "Musculação") {
    return [
      <Row
        key="musculacao"
        label="Musculação"
        lines={[
          workout.machines
            ? `${String(workout.machines).padStart(2, "0")} aparelhos (${workout.sets}×${workout.reps})`
            : "—",
        ]}
      />,
      ...block.items.map((item) => (
        <Row
          key={item.title}
          label={item.title}
          lines={item.lines.length ? item.lines.map((l) => lineText(l.athlete, l.text)) : ["—"]}
        />
      )),
    ];
  }
  if (block.label === "Peso") {
    // o próprio nome do peso (Pesos, Halter…) é o rótulo
    return block.items.map((item) => (
      <Row key={`peso-${item.title}`} label={item.title} lines={item.lines.map((l) => lineText(l.athlete, l.text))} />
    ));
  }
  return block.items.map((item) => (
    <Row
      key={`${block.label}-${item.title}`}
      label={block.label}
      lines={[item.title, ...item.lines.map((l) => lineText(l.athlete, l.text))].filter(Boolean)}
    />
  ));
}

export function WorkoutDetails({ workout, className = "" }: { workout: Workout; className?: string }) {
  const blocks = workoutBlocks(workout);
  const hasStrength = blocks.some((b) => b.label === "Musculação");
  return (
    <dl className={className}>
      {!hasStrength && <Row label="Musculação" lines={["—"]} />}
      {blocks.flatMap((block) => rowsOf(block, workout))}
    </dl>
  );
}
