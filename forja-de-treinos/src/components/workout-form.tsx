import {
  forwardRef,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { ChevronDown, ChevronUp, History, Pause, Pencil, Play, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  DEFAULT_ATHLETES,
  EXTRA_BASE_OPTIONS,
  FOCUS_LABEL,
  FOCUS_ORDER,
  INTENSITY_LABEL,
  type Focus,
  type FocusPart,
  type Intensity,
  type Workout,
  workoutFoci,
  workoutFocusParts,
  formatFocusParts,
} from "@/lib/types";
import { formatDuration } from "@/lib/format";
import { formatExtras, parseExtras, type ExtraItem } from "@/lib/extras";
import type { NovoSnapshot, NovoTimers } from "@/lib/novo-draft";
import { SuggestionSheet } from "@/components/suggestion-sheet";
import { hideHistory, unhideHistory, useHiddenHistory } from "@/lib/history-hidden";
import { addMachines, getLoad, pruneLoads, removeLoad, renameLoad, setLoad } from "@/lib/machine-loads";
import {
  DEFAULT_CARDIO_KINDS,
  readRememberedCardio,
  readRememberedNotes,
  rememberCardio,
  rememberNotes,
} from "@/lib/note-history";
import { useWorkoutStore } from "@/store/workouts";

const NOTE_LABEL_RE = /^aparelhos?\s*:\s*/i;

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Itens individuais de uma nota (aparelhos, exercicios...): separa por
 * virgula, ponto e virgula ou quebra de linha, sem repetir. "Aparelhos:" vira
 * um item so (o que vem depois dele e outro item); tudo em minusculas e o nome dos atletas, solto
 * ou entre parenteses/colchetes, sai de cada item.
 */
function noteLines(text: string, athleteNames: string[] = []): string[] {
  const names = athleteNames
    .map((n) => n.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp);
  const nameRe = names.length
    ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.join("|")})(?![\\p{L}\\p{N}])`, "giu")
    : null;
  const clean = (value: string) => {
    let item = value;
    if (nameRe) {
      item = item.replace(new RegExp(`[(\\[]\\s*${nameRe.source}\\s*[)\\]]`, "giu"), " ");
      item = item.replace(nameRe, " ");
    }
    return item
      .replace(/\(\s*\)|\[\s*\]/g, " ")
      .replace(/\s+/g, " ")
      .replace(/^[\s\-–—:]+|[\s\-–—]+$/g, "")
      .replace(/\.+$/, "")
      .trim();
  };

  const seen = new Set<string>();
  const items: string[] = [];
  const push = (item: string) => {
    const lower = item.toLocaleLowerCase("pt-BR");
    if (!lower || seen.has(lower)) return;
    seen.add(lower);
    // so "Aparelhos:" leva maiuscula; todo o resto fica em minusculas
    items.push(lower === "aparelhos:" ? "Aparelhos:" : lower);
  };
  for (const raw of text.split(/[\n,;]+/)) {
    const labelled = NOTE_LABEL_RE.exec(raw.trim());
    if (labelled) {
      push("Aparelhos:");
      push(clean(raw.trim().slice(labelled[0].length)));
    } else {
      push(clean(raw));
    }
  }
  return items;
}

/** Junta os itens da nota; depois de "Aparelhos:" segue so um espaco. */
function joinNotes(items: string[]): string {
  return items.reduce((acc, item, i) => {
    if (i === 0) return item;
    return acc.endsWith(":") ? `${acc} ${item}` : `${acc}, ${item}`;
  }, "");
}

/** Timer de treino esquecido ligado para sozinho depois disso. */
const TIMER_MAX_MS = 3 * 60 * 60 * 1000;

function formatStopwatch(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * Campo numerico com botõezinhos de mais (verde) e menos (vermelho) dentro
 * da caixa, alem de poder digitar direto. Espelha o Input padrao (mesmo
 * texto 24px), so acrescenta os steppers.
 */
const NumberField = forwardRef<
  HTMLInputElement,
  {
    value: number;
    onChange: (next: number) => void;
    min?: number;
    max?: number;
    step?: number;
    placeholder?: string;
    className?: string;
    /** Versao mais estreita (3 campos na mesma linha, como em "Outros treinos"). */
    dense?: boolean;
    "aria-label"?: string;
  }
>(function NumberField(
  { value, onChange, min = 0, max = 999, step = 1, placeholder = "0", className, dense, ...rest },
  ref,
) {
  return (
    <div className={cn("relative", className)}>
      <Input
        ref={ref}
        type="number"
        min={min}
        max={max}
        value={value || ""}
        placeholder={placeholder}
        onChange={(e) => onChange(Number(e.target.value) || 0)}
        className={cn(
          "[-moz-appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
          dense ? "h-16 pl-2 pr-[2.25rem] text-[21px]" : "h-16 pr-[3.75rem]",
        )}
        {...rest}
      />
      <div
        className={cn(
          "absolute inset-y-1 right-1 flex flex-col gap-0.5",
          dense ? "w-[1.9rem]" : "w-[2.6rem]",
        )}
      >
        <button
          type="button"
          tabIndex={-1}
          aria-label="Aumentar"
          onClick={() => onChange(Math.min(max, value + step))}
          className="flex flex-1 items-center justify-center rounded bg-ok text-background active:brightness-90"
        >
          <ChevronUp className="size-5" strokeWidth={3} />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Diminuir"
          onClick={() => onChange(Math.max(min, value - step))}
          className="flex flex-1 items-center justify-center rounded bg-danger text-background active:brightness-90"
        >
          <ChevronDown className="size-5" strokeWidth={3} />
        </button>
      </div>
    </div>
  );
});


/**
 * Campo de peso em kg (aceita virgula: "12,5"). Texto livre por dentro, para dar
 * para digitar o decimal sem o campo apagar no meio; o "kg" fica sempre ao lado e
 * os botoes de mais e menos continuam la, como nos outros campos numericos.
 */
function DecimalField({
  value,
  onChange,
  max = 999,
  step = 1,
  suffix = "kg",
  compact,
  className,
  ...rest
}: {
  value: number;
  onChange: (next: number) => void;
  max?: number;
  step?: number;
  suffix?: string;
  /** Linha mais baixa (peso por aparelho). */
  compact?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  const asText = (n: number) => (n > 0 ? String(n).replace(".", ",") : "");
  const parse = (t: string) => {
    const n = Number(t.trim().replace(",", "."));
    return Number.isFinite(n) && n > 0 ? Math.min(max, Math.round(n * 100) / 100) : 0;
  };
  const [text, setText] = useState(asText(value));
  useEffect(() => {
    if (parse(text) !== (value || 0)) setText(asText(value));
    // so reage quando o valor muda de fora (botoes ou outro lugar)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  function bump(delta: number) {
    const next = Math.max(0, Math.min(max, Math.round((value + delta) * 100) / 100));
    setText(asText(next));
    onChange(next);
  }

  return (
    <div className={cn("relative", className)}>
      <Input
        inputMode="decimal"
        value={text}
        placeholder="0"
        onChange={(e) => {
          const t = e.target.value.replace(/[^0-9.,]/g, "");
          setText(t);
          onChange(parse(t));
        }}
        className={cn("pl-3 pr-[4.2rem]", compact ? "h-12 text-[20px]" : "h-16 text-[22px]")}
        {...rest}
      />
      <span className="pointer-events-none absolute inset-y-0 right-[2.4rem] flex items-center text-[17px] text-faint">
        {suffix}
      </span>
      <div className="absolute inset-y-1 right-1 flex w-[1.9rem] flex-col gap-0.5">
        <button
          type="button"
          tabIndex={-1}
          aria-label="Aumentar peso"
          onClick={() => bump(step)}
          className="flex flex-1 items-center justify-center rounded bg-ok text-background active:brightness-90"
        >
          <ChevronUp className="size-5" strokeWidth={3} />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Diminuir peso"
          onClick={() => bump(-step)}
          className="flex flex-1 items-center justify-center rounded bg-danger text-background active:brightness-90"
        >
          <ChevronDown className="size-5" strokeWidth={3} />
        </button>
      </div>
    </div>
  );
}

/** Dois cartoes com o mesmo nome (apos corrigir um nome): junta no primeiro. */
function removeDuplicateMachines(list: { name: string; loads: { athlete: string; kg: number }[] }[]) {
  const seen = new Map<string, { name: string; loads: { athlete: string; kg: number }[] }>();
  for (const m of list) {
    const key = m.name.trim().toLowerCase();
    const cur = seen.get(key);
    if (!cur) seen.set(key, { ...m, loads: [...m.loads] });
    else for (const l of m.loads) if (!cur.loads.some((x) => x.athlete === l.athlete)) cur.loads.push(l);
  }
  return [...seen.values()];
}

export function WorkoutForm({
  initial,
  initialTimers,
  onSnapshot,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: Workout;
  /** Cronômetros de um rascunho salvo, para retomar de onde pararam. */
  initialTimers?: NovoTimers;
  /** Chamado a cada mudança de campo/cronômetro (a tela Novo usa para guardar o rascunho). */
  onSnapshot?: (snapshot: NovoSnapshot) => void;
  submitLabel: string;
  onSubmit: (workout: Workout) => void;
  onCancel: () => void;
}) {
  // Os aparelhos das notas viram cartoes de peso (mesmo sem peso ainda); a linha de
  // "Aparelhos e notas" fica livre so para digitar o proximo.
  const [draft, setDraft] = useState<Workout>(() => ({
    ...initial,
    notes: "",
    machineLoads: addMachines(
      initial.machineLoads,
      noteLines(initial.notes, [...DEFAULT_ATHLETES, ...initial.athletes]).filter((l) => l !== "Aparelhos:"),
    ),
  }));
  const foci: Focus[] = workoutFoci(draft);
  const [durationError, setDurationError] = useState("");
  const durationRef = useRef<HTMLInputElement>(null);
  const customAthletes = useWorkoutStore((s) => s.customAthletes);
  const addAthlete = useWorkoutStore((s) => s.addAthlete);
  const customExtras = useWorkoutStore((s) => s.customExtras);
  const addExtraType = useWorkoutStore((s) => s.addExtraType);
  const allWorkouts = useWorkoutStore((s) => s.workouts);
  const [notesAll, setNotesAll] = useState(false);
  // Campo de uma linha fina que cresce so se o texto passar para a linha de baixo.
  const notesRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = notesRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(56, el.scrollHeight)}px`;
  }, [draft.notes]);
  const [notesSheet, setNotesSheet] = useState(false);

  const noteAthletes = useMemo(
    () => Array.from(new Set([...DEFAULT_ATHLETES, ...customAthletes, ...allWorkouts.flatMap((w) => w.athletes)])),
    [customAthletes, allWorkouts],
  );

  // Historico de "Aparelhos e notas": tudo o que ja foi escrito (treinos salvos e
  // memoria gravada ao salvar), em ordem alfabetica; por padrao so o dos focos
  // do treino atual (ex.: pernas), com "Ver todos" para o resto.
  const [remembered] = useState(readRememberedNotes);
  const focusKey = foci.join("+");
  const hiddenNotes = useHiddenHistory("notes");
  const hiddenCardio = useHiddenHistory("cardio");
  const noteOptions = useMemo(() => {
    const items = new Map<string, { label: string; foci: Set<Focus> }>();
    const add = (label: string, itemFoci: Focus[]) => {
      const key = label.toLowerCase();
      const cur = items.get(key) ?? { label, foci: new Set<Focus>() };
      for (const f of itemFoci) cur.foci.add(f);
      items.set(key, cur);
    };
    for (const w of allWorkouts) {
      const wf = workoutFoci(w);
      for (const line of noteLines(w.notes, noteAthletes)) add(line, wf);
      for (const m of w.machineLoads ?? []) add(m.name, wf);
    }
    for (const r of Object.values(remembered)) add(r.label, r.foci);
    const wanted = focusKey.split("+") as Focus[];
    const matching = [...items.values()].filter((i) => wanted.some((f) => i.foci.has(f)));
    const chosen = notesAll || matching.length === 0 ? [...items.values()] : matching;
    // Itens que o usuario tirou do historico saem daqui, mas continuam nos treinos salvos.
    const labels = chosen
      .map((i) => i.label)
      .filter((l) => l !== "Aparelhos:" && !hiddenNotes.has(l.toLowerCase()));
    labels.sort((a, b) => a.localeCompare(b, "pt-BR"));
    return [{ label: "Aparelhos:", deletable: false }, ...labels.map((label) => ({ label }))];
  }, [allWorkouts, noteAthletes, remembered, focusKey, notesAll, hiddenNotes]);

  // Historico de cardio: os tipos de sempre + tudo o que ja foi digitado, em ordem alfabetica.
  const [rememberedCardio] = useState(readRememberedCardio);
  const [cardioPick, setCardioPick] = useState<number | null>(null);
  const cardioOptions = useMemo(() => {
    const seen = new Map<string, string>();
    const add = (raw: string) => {
      const label = raw.trim();
      if (label && !seen.has(label.toLowerCase())) seen.set(label.toLowerCase(), label);
    };
    DEFAULT_CARDIO_KINDS.forEach(add);
    rememberedCardio.forEach(add);
    for (const w of allWorkouts) for (const row of w.cardio) add(row.kind);
    return [...seen.values()]
      .filter((l) => !hiddenCardio.has(l.toLowerCase()))
      .sort((a, b) => a.localeCompare(b, "pt-BR"))
      .map((label) => ({ label }));
  }, [allWorkouts, rememberedCardio, hiddenCardio]);

  const athleteOptions = useMemo(
    () => Array.from(new Set([...DEFAULT_ATHLETES, ...customAthletes, ...initial.athletes])),
    [customAthletes, initial.athletes],
  );

  // Itens de "Outros treinos" ja marcados neste treino, cada um com suas
  // proprias series/repeticoes — guardados no mesmo campo de texto livre
  // (extras) como "Pesos (3x12), Flexão (4x20)", pelo formato ja usado antes
  // ("Alteres 3x12") continuar reconhecido nos graficos (stats.ts). Um item
  // sem numero digitado ainda fica sem o "(SxR)".
  const extraOptions = useMemo(
    () => Array.from(new Set([...EXTRA_BASE_OPTIONS, ...customExtras])),
    [customExtras],
  );
  const extraItems = useMemo(
    () => parseExtras(draft.extras, draft.athletes),
    [draft.extras, draft.athletes],
  );
  // Agrupa as linhas por nome (uma ou mais por item, uma por atleta quando
  // "+ Atleta" foi usado), preservando o indice real de cada uma no array
  // plano usado para gravar (extras e so uma string).
  const extraGroups = useMemo(() => {
    const map = new Map<string, { item: ExtraItem; index: number }[]>();
    extraItems.forEach((item, index) => {
      const key = item.name.toLowerCase();
      const rows = map.get(key) ?? [];
      rows.push({ item, index });
      map.set(key, rows);
    });
    return [...map.values()];
  }, [extraItems]);

  function patch(partial: Partial<Workout>) {
    setDraft((prev) => ({ ...prev, ...partial }));
  }

  function toggleExtra(name: string) {
    const has = extraItems.some((p) => p.name.toLowerCase() === name.toLowerCase());
    const next = has
      ? extraItems.filter((p) => p.name.toLowerCase() !== name.toLowerCase())
      : [...extraItems, { name, sets: 0, reps: 0 }];
    patch({ extras: formatExtras(next) });
  }

  function updateExtraAt(index: number, patchItem: Partial<ExtraItem>) {
    const next = extraItems.map((p, i) => (i === index ? { ...p, ...patchItem } : p));
    patch({ extras: formatExtras(next) });
  }

  function removeExtraAt(index: number) {
    patch({ extras: formatExtras(extraItems.filter((_, i) => i !== index)) });
  }

  /**
   * Uma segunda (ou terceira…) linha para o mesmo item, cada uma com seu
   * proprio atleta — igual ao "+ Linha" do Core, so que aqui já nasce ligada
   * a um atleta especifico (nao faz sentido "Ambos" quando ja tem duas
   * linhas separadas).
   */
  function addExtraAthleteRow(name: string) {
    const rows = extraItems
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => item.name.toLowerCase() === name.toLowerCase());
    const next = [...extraItems];
    const used = new Set(rows.map(({ item }) => item.athlete).filter((a): a is string => !!a));
    if (rows.length === 1 && !rows[0].item.athlete) {
      const first = draft.athletes[0];
      next[rows[0].index] = { ...rows[0].item, athlete: first };
      used.add(first);
    }
    next.push({ name, sets: 0, reps: 0, athlete: draft.athletes.find((a) => !used.has(a)) });
    patch({ extras: formatExtras(next) });
  }

  function handleNewExtraType() {
    const name = window.prompt("Nome do novo tipo de treino (ex.: Elástico, Escalada…)")?.trim();
    if (!name) return;
    addExtraType(name);
    if (!extraItems.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      patch({ extras: formatExtras([...extraItems, { name, sets: 0, reps: 0 }]) });
    }
  }

  function handleNewAthlete() {
    const name = window.prompt("Nome do novo atleta")?.trim();
    if (!name) return;
    addAthlete(name);
    setDraft((prev) =>
      prev.athletes.includes(name) ? prev : { ...prev, athletes: [...prev.athletes, name] },
    );
  }

  function toggleAthlete(name: string) {
    patch({
      athletes: draft.athletes.includes(name)
        ? draft.athletes.filter((a) => a !== name)
        : [...draft.athletes, name],
    });
  }

  // Mais de um foco no mesmo treino: o primeiro segue em `focus` (estatisticas
  // e filtros) e todos ficam no rotulo "Pernas + Braços", que ja e salvo.
  // Aparelhos firmados: cada um e um cartao de peso. Ao digitar na linha, o que vem
  // antes de virgula/ponto e virgula/quebra de linha (e tudo ao sair do campo) vira
  // cartao e sai da linha, que fica livre para o proximo.
  const machines = (draft.machineLoads ?? []).map((m) => m.name);

  function commitNotes(text: string, includeLast: boolean) {
    const parts = text.split(/[,;\n]/);
    const rest = includeLast ? "" : (parts.pop() ?? "");
    const items = noteLines(parts.join(","), noteAthletes).filter((l) => l !== "Aparelhos:");
    setDraft((prev) => ({
      ...prev,
      notes: rest,
      machineLoads: items.length > 0 ? addMachines(prev.machineLoads, items) : prev.machineLoads,
    }));
  }

  function removeMachine(name: string) {
    patch({ machineLoads: removeLoad(draft.machineLoads, name) });
  }

  function editMachine(name: string) {
    const next = window.prompt("Corrigir o nome do aparelho", name)?.trim().toLocaleLowerCase("pt-BR");
    if (!next || next === name.toLowerCase()) return;
    patch({
      machineLoads: removeDuplicateMachines(renameLoad(draft.machineLoads, name, next)),
    });
  }

  function toggleNote(label: string) {
    const key = label.toLowerCase();
    if (machines.some((m) => m.toLowerCase() === key)) {
      patch({ machineLoads: removeLoad(draft.machineLoads, label) });
    } else {
      patch({ machineLoads: addMachines(draft.machineLoads, [label]) });
    }
  }

  // Cada foco pode ser de um atleta so (dois treinos diferentes no mesmo dia):
  // "Pernas [Geovanil] + Braços [Vânia]". Sem atleta marcado vale para todos.
  const focusParts = workoutFocusParts(draft);

  function setParts(list: FocusPart[]) {
    patch({ focus: list[0].focus, focusLabel: formatFocusParts(list) });
  }

  function changeFocusAt(index: number, focus: Focus) {
    setParts(focusParts.map((p, i) => (i === index ? { ...p, focus } : p)));
  }

  function setFocusAthlete(index: number, athlete: string) {
    setParts(
      focusParts.map((p, i) => (i === index ? { ...p, athletes: athlete === "todos" ? null : [athlete] } : p)),
    );
  }

  function addFocus() {
    const next = FOCUS_ORDER.find((f) => !foci.includes(f));
    if (next) setParts([...focusParts, { focus: next, athletes: null }]);
  }

  function removeFocusAt(index: number) {
    const rest = focusParts.filter((_, i) => i !== index);
    // sobrou um foco so: volta a valer para todos
    setParts(rest.length === 1 ? [{ focus: rest[0].focus, athletes: null }] : rest);
  }

  // Timer unico (treino + descanso), um botao so: Iniciar -> Descansar -> Treinar ->
  // Descansar... O relogio grande soma os dois; abaixo ficam o tempo de treino e o
  // de descanso. A Duracao recebe o total a cada toque e ao Salvar treino, e o
  // descanso fica gravado no treino (restMin) para o Painel. So conta enquanto esta
  // tela fica aberta, como o resto do rascunho.
  type Phase = "idle" | "train" | "rest";
  const legacy = initialTimers;
  const [phase, setPhase] = useState<Phase>(
    legacy?.phase ?? (legacy?.timerRunning && legacy.timerStart ? "train" : "idle"),
  );
  const [phaseStart, setPhaseStart] = useState<number | null>(
    legacy?.phaseStart ?? (legacy?.timerRunning ? (legacy.timerStart ?? null) : null),
  );
  const [trainMs, setTrainMs] = useState(legacy?.trainMs ?? legacy?.timerFinalMs ?? 0);
  const [restMs, setRestMs] = useState(legacy?.restMs ?? 0);
  const [, setTimerTick] = useState(0);

  const segmentMs = phase !== "idle" && phaseStart ? Math.max(0, Date.now() - phaseStart) : 0;
  const liveTrainMs = trainMs + (phase === "train" ? segmentMs : 0);
  const liveRestMs = restMs + (phase === "rest" ? segmentMs : 0);
  const totalMs = Math.min(TIMER_MAX_MS, liveTrainMs + liveRestMs);

  function timeFields(train: number, rest: number) {
    const total = Math.min(TIMER_MAX_MS, train + rest);
    return {
      durationMin: Math.max(0, Math.round(total / 60000)),
      restMin: Math.max(0, Math.round(Math.min(rest, total) / 60000)),
    };
  }

  // Esqueceu o timer ligado: passou de 3h, ele para sozinho em 3h exatas (a Duracao
  // fica em 3h). Vale tambem ao reabrir um rascunho salvo.
  useEffect(() => {
    if (phase === "idle") return;
    const finishIfDue = () => {
      const seg = phaseStart ? Math.max(0, Date.now() - phaseStart) : 0;
      const train = trainMs + (phase === "train" ? seg : 0);
      const rest = restMs + (phase === "rest" ? seg : 0);
      if (train + rest < TIMER_MAX_MS) return false;
      const over = train + rest - TIMER_MAX_MS;
      const t = phase === "train" ? train - over : train;
      const r = phase === "rest" ? rest - over : rest;
      setPhase("idle");
      setPhaseStart(null);
      setTrainMs(t);
      setRestMs(r);
      setDurationError("");
      setDraft((prev) => ({ ...prev, ...timeFields(t, r) }));
      toast.info("O timer parou em 3h e a duração ficou em 3h.");
      return true;
    };
    if (finishIfDue()) return;
    const id = setInterval(() => {
      if (!finishIfDue()) setTimerTick((t) => t + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [phase, phaseStart, trainMs, restMs]);

  function handleTimerToggle() {
    const now = Date.now();
    if (phase === "idle") {
      // comecando (ou recomecando) do zero em treino
      setTrainMs(0);
      setRestMs(0);
      setPhaseStart(now);
      setPhase("train");
      return;
    }
    // fecha o trecho atual e troca de fase
    const seg = phaseStart ? Math.max(0, now - phaseStart) : 0;
    const train = trainMs + (phase === "train" ? seg : 0);
    const rest = restMs + (phase === "rest" ? seg : 0);
    setTrainMs(train);
    setRestMs(rest);
    setPhaseStart(now);
    setPhase(phase === "train" ? "rest" : "train");
    setDurationError("");
    patch(timeFields(train, rest));
  }

  function handleTimerReset() {
    setPhase("idle");
    setPhaseStart(null);
    setTrainMs(0);
    setRestMs(0);
  }

  useEffect(() => {
    onSnapshot?.({
      workout: draft,
      timers: { phase, phaseStart, trainMs, restMs },
    });
  }, [onSnapshot, draft, phase, phaseStart, trainMs, restMs]);

  const cardioRows = draft.cardio.filter((row) => row.kind.trim() && row.minutes > 0);
  const cardioTotal = cardioRows.reduce((sum, row) => sum + row.minutes, 0);
  const coreRows = draft.core.filter((row) => row.exercise.trim());

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!draft.date) return;

    // Duracao so e exigida quando nao ha outra referencia de tempo: o cardio
    // ja traz os proprios minutos; musculacao e core nao.
    let durationMin = draft.durationMin;
    let restMin = draft.restMin ?? 0;
    if (phase !== "idle") {
      // timer ainda ligado: o total dele vale como duracao
      const fields = timeFields(liveTrainMs, liveRestMs);
      durationMin = Math.max(1, fields.durationMin);
      restMin = fields.restMin;
    }
    if (durationMin <= 0) {
      if (cardioTotal > 0) {
        durationMin = cardioTotal;
      } else {
        const what =
          draft.machines > 0 ? "da musculação" : coreRows.length > 0 ? "do core" : "do treino";
        setDurationError(
          `Por favor, informe o tempo de duração ${what} (em minutos).`,
        );
        durationRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
        durationRef.current?.focus({ preventScroll: true });
        return;
      }
    }
    setDurationError("");
    // O que ainda estava na linha de digitar tambem entra (como aparelho/nota).
    const leftover = noteLines(draft.notes, noteAthletes).filter((l) => l !== "Aparelhos:");
    const allMachines = addMachines(draft.machineLoads, leftover);
    const savedNotes = allMachines.map((m) => m.name);
    rememberNotes(savedNotes, foci);
    void unhideHistory("notes", savedNotes);
    const savedCardio = cardioRows.map((r) => r.kind);
    rememberCardio(savedCardio);
    void unhideHistory("cardio", savedCardio);
    onSubmit({
      ...draft,
      durationMin,
      restMin: Math.min(restMin, durationMin),
      muscleGroups: draft.muscleGroups.map((g) => g.trim()).filter(Boolean),
      extras: draft.extras.trim(),
      // texto das notas = "Aparelhos: a, b" (mantem o corpo humano, o PDF e o historico lendo igual)
      notes: savedNotes.length > 0 ? joinNotes(["Aparelhos:", ...savedNotes]) : "",
      machineLoads: pruneLoads(allMachines, draft.athletes),
      core: coreRows,
      cardio: cardioRows,
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <Field label="Data">
        <Input
          type="date"
          required
          value={draft.date}
          onChange={(e) => patch({ date: e.target.value })}
        />
      </Field>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-3">
          <Label>Foco</Label>
          {foci.length < FOCUS_ORDER.length && (
            <button
              type="button"
              onClick={addFocus}
              className="flex min-h-9 items-center gap-1 rounded-full px-3 text-[18px] font-medium text-accent ring-1 ring-accent/50"
            >
              <Plus className="size-4" />
              Mais um foco
            </button>
          )}
        </div>
        {foci.map((focus, index) => (
          <div key={index} className="space-y-1.5">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <Segmented
                  value={focus}
                  onChange={(next: Focus) => changeFocusAt(index, next)}
                  isDisabled={(v) => v !== focus && foci.includes(v)}
                  options={FOCUS_ORDER.map((f) => ({ value: f, label: FOCUS_LABEL[f] }))}
                />
              </div>
              {index > 0 && (
                <button
                  type="button"
                  onClick={() => removeFocusAt(index)}
                  aria-label="Remover foco"
                  className="flex size-11 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
                >
                  <X className="size-5" />
                </button>
              )}
            </div>
            {foci.length > 1 && draft.athletes.length > 1 && (
              <div className="pl-1">
                <p className="mb-1 text-[19px] text-faint">Atleta deste foco</p>
                <Segmented
                  value={focusParts[index]?.athletes?.[0] ?? "todos"}
                  onChange={(athlete: string) => setFocusAthlete(index, athlete)}
                  options={[
                    { value: "todos", label: "Todos" },
                    ...draft.athletes.map((a) => ({ value: a, label: a })),
                  ]}
                />
              </div>
            )}
          </div>
        ))}
      </div>

      <Field label="Intensidade">
        <Segmented
          value={draft.intensity}
          onChange={(intensity: Intensity) => patch({ intensity })}
          options={(Object.keys(INTENSITY_LABEL) as Intensity[]).map((value) => ({
            value,
            label: INTENSITY_LABEL[value],
          }))}
        />
      </Field>

      <Field label="Atletas">
        <div className="flex flex-wrap gap-2">
          {athleteOptions.map((name) => {
            const on = draft.athletes.includes(name);
            return (
              <button
                key={name}
                type="button"
                onClick={() => toggleAthlete(name)}
                className={cn(
                  "min-h-[42px] rounded-full px-5 text-[24px] font-medium transition-colors duration-150",
                  on ? "bg-foreground text-background" : "bg-muted text-muted-foreground",
                )}
              >
                {name}
              </button>
            );
          })}
          <button
            type="button"
            onClick={handleNewAthlete}
            className="inline-flex min-h-[42px] items-center gap-1 rounded-full border border-dashed border-border px-5 text-[24px] font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground"
          >
            <Plus className="size-6" />
            Novo
          </button>
        </div>
      </Field>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-3">
          <Label>Timer</Label>
          {(phase !== "idle" || totalMs > 0) && (
            <button
              type="button"
              onClick={handleTimerReset}
              aria-label="Zerar timer"
              className="flex min-h-9 items-center gap-1 rounded-full px-3 text-[18px] font-medium text-muted-foreground ring-1 ring-border"
            >
              <Trash2 className="size-4" />
              Zerar
            </button>
          )}
        </div>
        <div className="rounded-2xl bg-muted px-5 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-display text-4xl leading-none tabular-nums tracking-tight text-foreground">
                {formatStopwatch(totalMs)}
              </p>
              <p className="mt-1 whitespace-nowrap text-[21px] leading-tight text-faint">
                {phase === "idle"
                  ? totalMs > 0
                    ? "Parado — reiniciar"
                    : "Toque para iniciar"
                  : phase === "train"
                    ? "Toque p/ descansar"
                    : "Toque p/ treinar"}
              </p>
            </div>
            <button
              type="button"
              onClick={handleTimerToggle}
              aria-label={
                phase === "idle" ? "Iniciar timer" : phase === "train" ? "Descansar" : "Voltar ao treino"
              }
              className={cn(
                "flex size-12 shrink-0 items-center justify-center rounded-full transition-colors duration-150",
                phase === "train" ? "bg-warn text-background" : "bg-ok text-background",
              )}
            >
              {phase === "train" ? (
                <Pause className="size-6" fill="currentColor" />
              ) : (
                <Play className="size-7 translate-x-0.5" fill="currentColor" />
              )}
            </button>
          </div>
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <div
              className={cn(
                "rounded-xl bg-background/50 px-3 py-1.5",
                phase === "train" && "ring-1 ring-ok/60",
              )}
            >
              <p className="text-[16px] leading-tight text-faint">Treino</p>
              <p className="font-display text-[22px] leading-tight tabular-nums text-foreground">
                {formatStopwatch(liveTrainMs)}
              </p>
            </div>
            <div
              className={cn(
                "rounded-xl bg-background/50 px-3 py-1.5",
                phase === "rest" && "ring-1 ring-warn/60",
              )}
            >
              <p className="text-[16px] leading-tight text-faint">Descanso</p>
              <p className="font-display text-[22px] leading-tight tabular-nums text-foreground">
                {formatStopwatch(liveRestMs)}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-5 gap-y-4">
        <Field label="Duração (min)">
          <NumberField
            ref={durationRef}
            min={0}
            max={300}
            step={5}
            value={draft.durationMin}
            onChange={(v) => {
              setDurationError("");
              patch({ durationMin: v });
            }}
          />
          {draft.durationMin > 0 ? (
            <p className="mt-1 text-[24px] tabular-nums text-faint">
              {formatDuration(draft.durationMin)}
            </p>
          ) : cardioTotal > 0 ? (
            <p className="mt-1 text-[24px] text-faint">
              Vale o tempo do cardio: {formatDuration(cardioTotal)}
            </p>
          ) : null}
        </Field>
        <Field label="Aparelhos">
          <NumberField
            min={0}
            max={20}
            value={draft.machines}
            onChange={(v) => patch({ machines: v })}
          />
        </Field>
        <Field label="Séries">
          <NumberField min={0} max={10} value={draft.sets} onChange={(v) => patch({ sets: v })} />
        </Field>
        <Field label="Repetições">
          <NumberField min={0} max={50} value={draft.reps} onChange={(v) => patch({ reps: v })} />
        </Field>
      </div>

      {durationError && (
        <p
          role="alert"
          className="rounded-lg bg-danger/10 px-4 py-3 text-[24px] leading-snug text-danger"
        >
          {durationError}
        </p>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-3">
          <Label>Aparelhos e notas</Label>
          <button
            type="button"
            onClick={() => setNotesSheet(true)}
            className="flex min-h-9 items-center gap-1 rounded-full px-3 text-[18px] font-medium text-accent ring-1 ring-accent/50"
          >
            <History className="size-4" />
            Histórico
          </button>
        </div>
        <Textarea
          ref={notesRef}
          rows={1}
          className="h-14 min-h-14 resize-none overflow-hidden py-3.5"
          placeholder="Aparelho, nota ou descrição…"
          value={draft.notes}
          onChange={(e) => {
            const text = e.target.value;
            if (/[,;\n]/.test(text)) commitNotes(text, false);
            else patch({ notes: text });
          }}
          onBlur={() => {
            if (draft.notes.trim()) commitNotes(draft.notes, true);
          }}
        />
        {machines.length > 0 && (
          <div className="space-y-2.5 pt-1">
            {machines.map((name) => {
              const names = draft.athletes.length > 0 ? draft.athletes : ["Atleta"];
              return (
                <div key={name} className="stat-tile space-y-2 p-3">
                  <p className="break-words font-display text-[26px] leading-tight text-foreground">{name}</p>
                  <div className="flex items-end gap-2.5">
                    <div className={cn("grid min-w-0 flex-1 gap-2", names.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
                      {names.map((athlete) => (
                        <div key={athlete} className="min-w-0">
                          {draft.athletes.length > 0 && (
                            <p className="mb-0.5 truncate pl-1 font-display text-[24px] leading-tight text-foreground">
                              {athlete}
                            </p>
                          )}
                          <DecimalField
                            compact
                            value={getLoad(draft.machineLoads, name, athlete)}
                            max={500}
                            step={2.5}
                            aria-label={`Peso de ${athlete} em ${name}`}
                            onChange={(kg) =>
                              patch({ machineLoads: setLoad(draft.machineLoads, name, athlete, kg) })
                            }
                          />
                        </div>
                      ))}
                    </div>
                    {/* lapis e lixeira: mesma coluna e mesmo tamanho dos botoes verde e vermelho */}
                    <div className="flex h-12 w-[1.9rem] shrink-0 flex-col gap-0.5">
                      <button
                        type="button"
                        onClick={() => editMachine(name)}
                        aria-label={`Editar ${name}`}
                        title="Editar"
                        className="btn-3d flex flex-1 items-center justify-center !rounded"
                      >
                        <Pencil className="size-4" />
                      </button>
                      <button
                        type="button"
                        data-danger="true"
                        onClick={() => removeMachine(name)}
                        aria-label={`Excluir ${name}`}
                        title="Excluir"
                        className="btn-3d flex flex-1 items-center justify-center !rounded"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <SuggestionSheet
        open={notesSheet}
        onClose={() => setNotesSheet(false)}
        title="Aparelhos e notas"
        hint={
          notesAll
            ? "Todos os seus aparelhos e notas, em ordem alfabética"
            : `Os que você já usou em ${foci.map((f) => FOCUS_LABEL[f]).join(" + ").toLowerCase()}, em ordem alfabética`
        }
        toggle={{
          label: notesAll ? `Só de ${foci.map((f) => FOCUS_LABEL[f]).join(" + ")}` : "Ver todos",
          onToggle: () => setNotesAll((v) => !v),
        }}
        options={noteOptions}
        onDelete={(label) => {
          if (
            !window.confirm(
              `Tirar "${label}" do histórico? Os treinos já salvos continuam com ele e ele segue valendo nos gráficos.`,
            )
          )
            return;
          void hideHistory("notes", label);
        }}
        isSelected={(n) => machines.some((m) => m.toLowerCase() === n.toLowerCase())}
        onToggle={toggleNote}
        emptyText="Nada guardado ainda. O que você escrever e salvar aparece aqui da próxima vez."
      />

      <Field label="Outros treinos">
        <div className="flex flex-wrap gap-2">
          {extraOptions.map((name) => {
            const on = extraItems.some((p) => p.name.toLowerCase() === name.toLowerCase());
            return (
              <button
                key={name}
                type="button"
                onClick={() => toggleExtra(name)}
                className={cn(
                  "min-h-14 rounded-full px-5 text-[24px] font-medium transition-colors duration-150",
                  on ? "bg-foreground text-background" : "bg-muted text-muted-foreground",
                )}
              >
                {name}
              </button>
            );
          })}
          <button
            type="button"
            onClick={handleNewExtraType}
            className="inline-flex min-h-14 items-center gap-1 rounded-full border border-dashed border-border px-5 text-[24px] font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground"
          >
            <Plus className="size-6" />
            Novo
          </button>
        </div>

        {extraGroups.length > 0 && (
          <div className="mt-3 space-y-4">
            {extraGroups.map((rows) => {
              const name = rows[0].item.name;
              const split = rows.length > 1;
              return (
                <div key={name}>
                  <p className="text-[24px] text-faint">{name}</p>
                  <div className="mt-1 grid grid-cols-[1fr_1fr_1.75fr] gap-1.5 pr-[3.25rem] text-[17px] text-faint">
                    <span className="pl-1">Séries</span>
                    <span className="pl-1">Repet.</span>
                    <span className="pl-1">Peso</span>
                  </div>
                  <div className="mt-1 space-y-3">
                    {rows.map(({ item, index }, i) => (
                      <div key={index}>
                        <div className="flex items-start gap-2">
                          <div className="grid flex-1 grid-cols-[1fr_1fr_1.75fr] gap-1.5">
                            <NumberField
                              dense
                              min={0}
                              max={10}
                              value={item.sets}
                              aria-label={`Séries de ${name}${split ? ` ${i + 1}` : ""}`}
                              onChange={(v) => updateExtraAt(index, { sets: v })}
                            />
                            <NumberField
                              dense
                              min={0}
                              max={50}
                              value={item.reps}
                              aria-label={`Repetições de ${name}${split ? ` ${i + 1}` : ""}`}
                              onChange={(v) => updateExtraAt(index, { reps: v })}
                            />
                            <DecimalField
                              value={item.weight ?? 0}
                              max={500}
                              aria-label={`Peso em kg de ${name}${split ? ` ${i + 1}` : ""}`}
                              onChange={(v) => updateExtraAt(index, { weight: v > 0 ? v : undefined })}
                            />
                          </div>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-14 shrink-0"
                            aria-label={`Remover ${name}${item.athlete ? ` de ${item.athlete}` : ""}`}
                            onClick={() => removeExtraAt(index)}
                          >
                            <Trash2 />
                          </Button>
                        </div>
                        {draft.athletes.length > 1 && (
                          <div className="mt-1.5">
                            <Segmented
                              value={item.athlete ?? "todos"}
                              onChange={(athlete: string) =>
                                updateExtraAt(index, {
                                  athlete: athlete === "todos" ? undefined : athlete,
                                })
                              }
                              options={
                                split
                                  ? draft.athletes.map((a) => ({ value: a, label: a }))
                                  : [
                                      { value: "todos", label: "Ambos" },
                                      ...draft.athletes.map((a) => ({ value: a, label: a })),
                                    ]
                              }
                            />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                  {draft.athletes.length > 1 && rows.length < draft.athletes.length && (
                    <button
                      type="button"
                      onClick={() => addExtraAthleteRow(name)}
                      className="mt-2 inline-flex min-h-11 items-center gap-1 rounded-full border border-dashed border-border px-4 text-[21px] font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground"
                    >
                      <Plus className="size-5" />
                      Atleta
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Field>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>Core</Label>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-12 text-[24px] [&_svg]:size-6"
            onClick={() =>
              patch({
                core: [...draft.core, { exercise: "Abdominal", sets: 3, reps: 12 }],
              })
            }
          >
            <Plus />
            Linha
          </Button>
        </div>
        {draft.core.length === 0 ? (
          <p className="text-[24px] text-faint">Nenhum exercício de core.</p>
        ) : (
          <div className="space-y-2">
            {draft.core.map((row, index) => (
              <div key={index} className="grid grid-cols-12 gap-2">
                <Input
                  className="col-span-12"
                  value={row.exercise}
                  onChange={(e) => {
                    const next = [...draft.core];
                    next[index] = { ...row, exercise: e.target.value };
                    patch({ core: next });
                  }}
                />
                <NumberField
                  className="col-span-5"
                  min={0}
                  max={20}
                  value={row.sets}
                  onChange={(v) => {
                    const next = [...draft.core];
                    next[index] = { ...row, sets: v };
                    patch({ core: next });
                  }}
                />
                <NumberField
                  className="col-span-5"
                  min={0}
                  max={100}
                  value={row.reps}
                  onChange={(v) => {
                    const next = [...draft.core];
                    next[index] = { ...row, reps: v };
                    patch({ core: next });
                  }}
                />
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="col-span-2 h-14"
                  aria-label="Remover core"
                  onClick={() => patch({ core: draft.core.filter((_, i) => i !== index) })}
                >
                  <Trash2 />
                </Button>
                <Input
                  className="col-span-12"
                  placeholder="Atleta (opcional)"
                  value={row.athlete ?? ""}
                  onChange={(e) => {
                    const next = [...draft.core];
                    next[index] = { ...row, athlete: e.target.value || undefined };
                    patch({ core: next });
                  }}
                />
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>Cardio</Label>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-12 text-[24px] [&_svg]:size-6"
            onClick={() => patch({ cardio: [...draft.cardio, { kind: "Bike", minutes: 0 }] })}
          >
            <Plus />
            Linha
          </Button>
        </div>
        {draft.cardio.length === 0 ? (
          <p className="text-[24px] text-faint">Nenhum cardio.</p>
        ) : (
          <div className="space-y-2">
            {draft.cardio.map((row, index) => (
              <div key={index} className="grid grid-cols-12 gap-2">
                <div className="relative col-span-5">
                  <Input
                    className="pr-12"
                    value={row.kind}
                    placeholder="Ex.: Bike"
                    onChange={(e) => {
                      const next = [...draft.cardio];
                      next[index] = { ...row, kind: e.target.value };
                      patch({ cardio: next });
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setCardioPick(index)}
                    aria-label="Histórico de cardio"
                    title="Histórico de cardio"
                    className="absolute inset-y-1.5 right-1.5 flex w-9 items-center justify-center rounded-lg bg-surface text-accent active:brightness-90"
                  >
                    <History className="size-5" />
                  </button>
                </div>
                <NumberField
                  className="col-span-5"
                  min={0}
                  max={300}
                  step={5}
                  value={row.minutes}
                  onChange={(v) => {
                    const next = [...draft.cardio];
                    next[index] = { ...row, minutes: v };
                    patch({ cardio: next });
                  }}
                />
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="col-span-2 h-14"
                  aria-label="Remover cardio"
                  onClick={() => patch({ cardio: draft.cardio.filter((_, i) => i !== index) })}
                >
                  <Trash2 />
                </Button>
                <Input
                  className="col-span-12"
                  placeholder="Atleta (opcional)"
                  value={row.athlete ?? ""}
                  onChange={(e) => {
                    const next = [...draft.cardio];
                    next[index] = { ...row, athlete: e.target.value || undefined };
                    patch({ cardio: next });
                  }}
                />
              </div>
            ))}
          </div>
        )}
        <SuggestionSheet
          open={cardioPick !== null}
          onClose={() => setCardioPick(null)}
          title="Histórico de cardio"
          hint="Toque para escolher o tipo desta linha"
          options={cardioOptions}
          onDelete={(label) => {
            if (
              !window.confirm(
                `Tirar "${label}" do histórico? Os treinos já salvos continuam com ele e ele segue valendo nos gráficos.`,
              )
            )
              return;
            void hideHistory("cardio", label);
          }}
          isSelected={(k) =>
            cardioPick !== null && (draft.cardio[cardioPick]?.kind ?? "").trim().toLowerCase() === k.toLowerCase()
          }
          onToggle={(label) => {
            if (cardioPick === null) return;
            const next = [...draft.cardio];
            if (next[cardioPick]) next[cardioPick] = { ...next[cardioPick], kind: label };
            patch({ cardio: next });
            setCardioPick(null);
          }}
          emptyText="Nenhum tipo de cardio ainda. O que você digitar e salvar aparece aqui."
        />
      </section>

      <div className="sticky bottom-0 -mx-5 mt-2 flex gap-2 border-t border-border bg-background/95 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-md">
        <Button
          type="button"
          variant="secondary"
          className="h-14 flex-1 text-[24px]"
          onClick={onCancel}
        >
          Cancelar
        </Button>
        <Button type="submit" className="h-14 flex-1 text-[24px]">
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}

function Segmented<T extends string>({
  value,
  onChange,
  options,
  isDisabled,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
  isDisabled?: (value: T) => boolean;
}) {
  return (
    <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
      {options.map((opt) => {
        const on = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            disabled={isDisabled?.(opt.value)}
            onClick={() => onChange(opt.value)}
            className={cn(
              "min-h-[42px] rounded-md text-[24px] font-medium transition-colors duration-150 disabled:opacity-35",
              on ? "bg-foreground text-background" : "text-muted-foreground",
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
