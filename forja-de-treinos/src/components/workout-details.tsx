import { workoutBlocks } from "@/lib/workout-lines";
import type { Workout } from "@/lib/types";

/**
 * Ficha do dia: um bloco por tipo, com o título do aparelho/exercício em destaque
 * claro e, embaixo, "Atleta: 3 séries de 12 com 20 kg" para cada atleta.
 */
export function WorkoutDetails({ workout, className = "" }: { workout: Workout; className?: string }) {
  const blocks = workoutBlocks(workout);
  return (
    <dl className={className}>
      {blocks.map((block) => (
        <div key={block.label} className="flex flex-col">
          <dt className="text-faint">
            {block.label}
            {block.summary ? <span className="text-muted-foreground"> · {block.summary}</span> : null}
          </dt>
          {block.note ? <dd className="min-w-0 text-foreground">{block.note}</dd> : null}
          {block.items.map((item) => (
            <dd key={item.title} className="min-w-0">
              <span className="font-medium text-foreground">{item.title}</span>
              {item.lines.map((line, i) => (
                <span key={i} className="block text-muted-foreground">
                  {line.athlete ? <span className="text-foreground">{line.athlete}: </span> : null}
                  {line.text}
                </span>
              ))}
            </dd>
          ))}
        </div>
      ))}
    </dl>
  );
}
