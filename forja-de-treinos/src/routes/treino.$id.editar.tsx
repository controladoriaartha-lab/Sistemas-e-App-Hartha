import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { WorkoutForm } from "@/components/workout-form";
import { Button } from "@/components/ui/button";
import { clearEditDraft, loadEditDraft, saveEditDraft, type NovoSnapshot } from "@/lib/novo-draft";
import { displayFocusLabel, type Workout } from "@/lib/types";
import { useWorkoutStore } from "@/store/workouts";

export const Route = createFileRoute("/treino/$id/editar")({ component: EditWorkoutPage });

function EditWorkoutPage() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const workout = useWorkoutStore((s) => s.workouts.find((w) => w.id === id));

  useEffect(() => {
    if (!workout) clearEditDraft();
  }, [workout]);

  if (!workout) {
    return (
      <main className="px-5 pt-16 text-center">
        <p className="font-display text-2xl">Treino não encontrado</p>
        <Button className="mt-4" onClick={() => navigate({ to: "/" })}>
          Voltar ao diário
        </Button>
      </main>
    );
  }

  return <Editor key={workout.id} workout={workout} />;
}

/**
 * Como na tela Novo, a edição em andamento fica guardada no aparelho: fechar o app
 * não perde as mudanças nem o cronômetro. Só é descartada em Cancelar ou Salvar
 * (a setinha de voltar mantém quando o cronômetro está rodando).
 */
function Editor({ workout }: { workout: Workout }) {
  const navigate = useNavigate();
  const updateWorkout = useWorkoutStore((s) => s.updateWorkout);
  const [saved] = useState(() => loadEditDraft(workout));
  const [initial] = useState(() => saved?.workout ?? workout);
  const latest = useRef<NovoSnapshot | null>(saved);
  const untouched = useRef<string | null>(null);

  const handleSnapshot = useCallback(
    (snapshot: NovoSnapshot) => {
      latest.current = snapshot;
      const text = JSON.stringify(snapshot);
      untouched.current ??= text;
      // Só abrir e olhar não cria rascunho.
      if (!saved && text === untouched.current) return clearEditDraft();
      const current = useWorkoutStore.getState().workouts.find((w) => w.id === snapshot.workout.id);
      if (current) saveEditDraft(current, snapshot);
    },
    [saved],
  );

  const close = () => void navigate({ to: "/treino/$id", params: { id: workout.id } });

  return (
    <main className="relative px-5 pb-4 pt-6">
      <header className="mb-6 flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Voltar"
          onClick={() => {
            if (!latest.current?.timers.timerRunning) clearEditDraft();
            close();
          }}
        >
          <ArrowLeft />
        </Button>
        <div>
          <p className="font-display text-[28px] font-medium leading-tight text-accent">Editar</p>
          <h1 className="font-display text-[28px] font-medium leading-tight tracking-tight">{displayFocusLabel(workout.focusLabel)}</h1>
        </div>
      </header>
      <WorkoutForm
        initial={initial}
        initialTimers={saved?.timers}
        previousTime={{ durationMin: workout.durationMin, restMin: workout.restMin ?? 0 }}
        onSnapshot={handleSnapshot}
        submitLabel="Salvar alterações"
        onCancel={() => {
          clearEditDraft();
          close();
        }}
        onSubmit={(next) => {
          clearEditDraft();
          updateWorkout(workout.id, next);
          toast.success("Alterações salvas no aparelho");
          void navigate({ to: "/treino/$id", params: { id: workout.id } });
        }}
      />
    </main>
  );
}
