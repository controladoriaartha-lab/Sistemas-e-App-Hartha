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
import { ChevronDown, ChevronUp, History, Pencil, Play, Plus, RotateCcw, Square, Trash2, Volume2, X } from "lucide-react";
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
  type MachineLoad,
  type Workout,
  workoutFoci,
  workoutFocusParts,
  formatFocusParts,
} from "@/lib/types";
import { formatDuration } from "@/lib/format";
import { formatExtras, parseExtras, type ExtraItem } from "@/lib/extras";
import type { NovoSnapshot, NovoTimers } from "@/lib/novo-draft";
import { SuggestionSheet } from "@/components/suggestion-sheet";
import { EditSheet, type EditField } from "@/components/edit-sheet";
import { renameAthleteIn, renameCardioIn, renameExtraIn } from "@/lib/rename";
import { hideHistory, unhideHistory, useHiddenHistory } from "@/lib/history-hidden";
import {
  addMachines,
  getLoadEntry,
  patchLoad,
  isSkipped,
  pruneLoads,
  removeLoad,
  renameLoad,
  setLoad,
  setSkipped,
  touchMachines,
} from "@/lib/machine-loads";
import {
  DEFAULT_CARDIO_KINDS,
  readRememberedCardio,
  readRememberedNotes,
  rememberCardio,
  rememberNotes,
  renameRememberedCardio,
  renameRememberedNote,
} from "@/lib/note-history";
import { useWorkoutStore } from "@/store/workouts";

type Editor =
  | { kind: "machine"; name: string }
  | { kind: "extra"; name: string }
  | { kind: "core"; index: number }
  | { kind: "cardio"; index: number }
  | { kind: "note"; name: string }
  | { kind: "cardiokind"; name: string };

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

/** Troca o nome de um aparelho/nota em um treino salvo (texto das notas e cargas). */
function renameNoteIn(w: Workout, from: string, to: string): Workout {
  const key = from.toLowerCase();
  const hasLoad = (w.machineLoads ?? []).some((m) => m.name.trim().toLowerCase() === key);
  const items = noteLines(w.notes, [...DEFAULT_ATHLETES, ...w.athletes]);
  const hasNote = items.some((i) => i === key);
  if (!hasLoad && !hasNote) return w;
  return {
    ...w,
    machineLoads: hasLoad ? removeDuplicateMachines(renameLoad(w.machineLoads, from, to)) : w.machineLoads,
    notes: hasNote ? joinNotes(items.map((i) => (i === key ? to : i))) : w.notes,
  };
}

/** Timer de treino esquecido ligado para sozinho depois disso. */
const TIMER_MAX_MS = 3 * 60 * 60 * 1000;

function formatStopwatch(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

const REST_VOLUME_KEY = "forja-rest-volume-v1";

function readRestVolume(): number {
  try {
    const raw = localStorage.getItem(REST_VOLUME_KEY);
    const n = raw !== null ? Number(raw) : 0;
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
  } catch {
    return 0;
  }
}

/**
 * Tres bipes curtos quando o descanso termina — sem depender de nenhum arquivo de
 * audio. `volume` vai de 0 (nivel ja reforcado de fabrica) a 1 (o dobro disso); passa
 * por um compressor pra ganho acima de 1 nao estourar/distorcer feio.
 */
function playRestBeep(volume = 0) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof window.AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-18, ctx.currentTime);
    compressor.ratio.setValueAtTime(14, ctx.currentTime);
    compressor.connect(ctx.destination);
    const peak = 1 + Math.min(1, Math.max(0, volume));
    const tone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "square";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(peak, ctx.currentTime + start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + duration);
      osc.connect(gain);
      gain.connect(compressor);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + duration + 0.05);
    };
    tone(1760, 0, 0.16);
    tone(1760, 0.2, 0.16);
    tone(2349, 0.4, 0.3);
    setTimeout(() => void ctx.close(), 1200);
  } catch {
    // aparelho sem suporte a Web Audio — segue sem som, nao quebra o timer
  }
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
    /** Sem caixa propria: vive dentro de um botao integral (Fuse). */
    bare?: boolean;
    "aria-label"?: string;
  }
>(function NumberField(
  { value, onChange, min = 0, max = 999, step = 1, placeholder = "0", className, dense, bare, ...rest },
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
          dense ? "h-16 pl-2 pr-[1.9rem] text-[21px]" : "h-16 pr-[2.9rem]",
          bare && "!rounded-none !bg-transparent !shadow-none",
        )}
        {...rest}
      />
      <div
        className={cn(
          "absolute inset-y-1 right-1 flex flex-col gap-0.5",
          dense ? "w-[1.5rem]" : "w-[2rem]",
        )}
      >
        <button
          type="button"
          tabIndex={-1}
          aria-label="Aumentar"
          onClick={() => onChange(Math.min(max, value + step))}
          className="flex flex-1 items-center justify-center rounded bg-ok text-background active:brightness-90"
        >
          <ChevronUp className="size-4" strokeWidth={3} />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Diminuir"
          onClick={() => onChange(Math.max(min, value - step))}
          className="flex flex-1 items-center justify-center rounded bg-danger text-background active:brightness-90"
        >
          <ChevronDown className="size-4" strokeWidth={3} />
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
  bare,
  className,
  ...rest
}: {
  value: number;
  onChange: (next: number) => void;
  max?: number;
  step?: number;
  suffix?: string;
  /** Linha mais baixa. */
  compact?: boolean;
  /** Sem caixa propria: vive dentro de um botao integral (Fuse). */
  bare?: boolean;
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
        className={cn(
          "pl-3 pr-[3.3rem]",
          compact ? "h-12 text-[20px]" : "h-16 text-[22px]",
          bare && "!rounded-none !bg-transparent !shadow-none",
        )}
        {...rest}
      />
      <span className="pointer-events-none absolute inset-y-0 right-[1.9rem] flex items-center text-[17px] text-faint">
        {suffix}
      </span>
      <div className="absolute inset-y-1 right-1 flex w-[1.5rem] flex-col gap-0.5">
        <button
          type="button"
          tabIndex={-1}
          aria-label="Aumentar peso"
          onClick={() => bump(step)}
          className="flex flex-1 items-center justify-center rounded bg-ok text-background active:brightness-90"
        >
          <ChevronUp className="size-4" strokeWidth={3} />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Diminuir peso"
          onClick={() => bump(-step)}
          className="flex flex-1 items-center justify-center rounded bg-danger text-background active:brightness-90"
        >
          <ChevronDown className="size-4" strokeWidth={3} />
        </button>
      </div>
    </div>
  );
}

/** Dois cartoes com o mesmo nome (apos corrigir um nome): junta no primeiro. */
function removeDuplicateMachines(list: MachineLoad[]) {
  const seen = new Map<string, MachineLoad>();
  for (const m of list) {
    const key = m.name.trim().toLowerCase();
    const cur = seen.get(key);
    if (!cur) seen.set(key, { ...m, loads: [...m.loads] });
    else {
      for (const l of m.loads) if (!cur.loads.some((x) => x.athlete === l.athlete)) cur.loads.push(l);
      // so continua fora quem estava fora dos dois
      cur.skip = (cur.skip ?? []).filter((a) => m.skip?.includes(a));
    }
  }
  return [...seen.values()];
}

export function WorkoutForm({
  initial,
  initialTimers,
  previousTime,
  onSnapshot,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: Workout;
  /** Cronômetros de um rascunho salvo, para retomar de onde pararam. */
  initialTimers?: NovoTimers;
  /** Tempo já registrado no treino em edição, para o cronômetro poder continuar dele. */
  previousTime?: { durationMin: number; restMin: number };
  /** Chamado a cada mudança de campo/cronômetro (a tela Novo usa para guardar o rascunho). */
  onSnapshot?: (snapshot: NovoSnapshot) => void;
  submitLabel: string;
  onSubmit: (workout: Workout) => void;
  onCancel: () => void;
}) {
  // Os aparelhos das notas viram cartoes de peso (mesmo sem peso ainda); a linha de
  // "Aparelhos e notas" fica livre so para digitar o proximo.
  // Rascunho retomado (initialTimers) volta como estava, inclusive o que ainda era digitado.
  const [draft, setDraft] = useState<Workout>(() =>
    initialTimers
      ? initial
      : {
          ...initial,
          notes: "",
          machineLoads: addMachines(
            initial.machineLoads,
            noteLines(initial.notes, [...DEFAULT_ATHLETES, ...initial.athletes]).filter((l) => l !== "Aparelhos:"),
          ),
        },
  );
  const foci: Focus[] = workoutFoci(draft);
  const [durationError, setDurationError] = useState("");
  const durationRef = useRef<HTMLInputElement>(null);
  const customAthletes = useWorkoutStore((s) => s.customAthletes);
  const addAthlete = useWorkoutStore((s) => s.addAthlete);
  const customExtras = useWorkoutStore((s) => s.customExtras);
  const addExtraType = useWorkoutStore((s) => s.addExtraType);
  const removeExtraType = useWorkoutStore((s) => s.removeExtraType);
  const [extrasSheet, setExtrasSheet] = useState(false);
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
  const [remembered, setRemembered] = useState(readRememberedNotes);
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
  const [rememberedCardio, setRememberedCardio] = useState(readRememberedCardio);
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

  // Atletas que foram renomeados aqui: o nome antigo sai da lista de escolha.
  const [gone, setGone] = useState<string[]>([]);
  const athleteOptions = useMemo(
    () =>
      Array.from(new Set([...DEFAULT_ATHLETES, ...customAthletes, ...initial.athletes])).filter(
        (a) => !gone.includes(a),
      ),
    [customAthletes, initial.athletes, gone],
  );
  const [editor, setEditor] = useState<Editor | null>(null);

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

  // O contador "Aparelhos" acompanha os aparelhos descritos (como o timer na duração):
  // cada aparelho que entra ou sai das notas muda o número sozinho. Abrir um treino
  // salvo não mexe no que já estava lá — só vale a partir da próxima mudança.
  const lastMachineCount = useRef(machines.length);
  useEffect(() => {
    if (machines.length === lastMachineCount.current) return;
    lastMachineCount.current = machines.length;
    setDraft((prev) => (prev.machines === Math.min(20, machines.length) ? prev : { ...prev, machines: Math.min(20, machines.length) }));
  }, [machines.length]);

  function commitNotes(text: string, includeLast: boolean) {
    const parts = text.split(/[,;\n]/);
    const rest = includeLast ? "" : (parts.pop() ?? "");
    const items = noteLines(parts.join(","), noteAthletes).filter((l) => l !== "Aparelhos:");
    setDraft((prev) => ({
      ...prev,
      notes: rest,
      machineLoads: items.length > 0 ? touchMachines(prev.machineLoads, items) : prev.machineLoads,
    }));
  }

  function removeMachine(name: string) {
    patch({ machineLoads: removeLoad(draft.machineLoads, name) });
  }

  /** Lixeira do atleta: tira so ele do aparelho; se ninguem sobrar, o aparelho sai. */
  function removeAthleteFromMachine(name: string, athlete: string) {
    const next = setSkipped(draft.machineLoads, name, athlete, true);
    const nobody = draft.athletes.every((a) => isSkipped(next, name, a));
    patch({ machineLoads: nobody ? removeLoad(next, name) : next });
  }

  function renameAthlete(from: string, to: string) {
    const store = useWorkoutStore.getState();
    const hits = store.workouts.filter((w) => renameAthleteIn(w, from, to) !== w).length;
    const everywhere =
      hits > 0 &&
      window.confirm(
        `Trocar "${from}" por "${to}" também em ${hits} treino${hits > 1 ? "s" : ""} já salvo${hits > 1 ? "s" : ""}? (Cancelar troca só neste treino.)`,
      );
    setDraft((prev) => renameAthleteIn(prev, from, to));
    store.renameCustomAthlete(from, to);
    if (everywhere) store.mapWorkouts((w) => renameAthleteIn(w, from, to));
    setGone((g) => [...g, from]);
  }

  /** Confirma a troca em todos os treinos salvos que mudariam; false se o usuario desistiu. */
  function confirmEverywhere(fn: (w: Workout) => Workout, what: string): boolean {
    const hits = useWorkoutStore.getState().workouts.filter((w) => fn(w) !== w).length;
    if (hits === 0) return true;
    return window.confirm(`Trocar ${what} em ${hits} treino${hits > 1 ? "s" : ""} já salvo${hits > 1 ? "s" : ""}?`);
  }

  function editorFields(): EditField[] {
    if (!editor) return [];
    switch (editor.kind) {
      case "machine":
        return [
          { key: "name", label: "Aparelho", value: editor.name },
          ...draft.athletes.map((a, i) => ({ key: `a${i}`, label: `Atleta ${i + 1}`, value: a })),
        ];
      case "extra":
        return [{ key: "name", label: "Tipo de treino", value: editor.name }];
      case "core":
        return [{ key: "name", label: "Exercício", value: draft.core[editor.index]?.exercise ?? "" }];
      case "cardio":
        return [{ key: "name", label: "Tipo de cardio", value: draft.cardio[editor.index]?.kind ?? "" }];
      case "note":
        return [{ key: "name", label: "Aparelho ou nota", value: editor.name }];
      case "cardiokind":
        return [{ key: "name", label: "Tipo de cardio", value: editor.name }];
    }
  }

  function editorTitle(): string {
    if (!editor) return "";
    switch (editor.kind) {
      case "machine":
        return "Editar aparelho e atletas";
      case "extra":
        return "Corrigir tipo de treino";
      case "core":
        return "Editar core";
      case "cardio":
      case "cardiokind":
        return "Editar cardio";
      case "note":
        return "Corrigir aparelho ou nota";
    }
  }

  function editorHint(): string | undefined {
    if (!editor) return undefined;
    switch (editor.kind) {
      case "machine":
        return "O aparelho vale só neste treino; o nome do atleta vale no treino todo.";
      case "extra":
      case "note":
      case "cardiokind":
        return "A correção vale no histórico e nos treinos já salvos.";
      default:
        return undefined;
    }
  }

  function saveEditor(values: Record<string, string>) {
    if (!editor) return;
    const clean = (v: string | undefined) => (v ?? "").trim();
    const name = clean(values.name);
    if (editor.kind === "machine") {
      const next = name.toLocaleLowerCase("pt-BR");
      const from = editor.name;
      if (next && next !== from.toLowerCase()) {
        setDraft((prev) => ({
          ...prev,
          machineLoads: removeDuplicateMachines(renameLoad(prev.machineLoads, from, next)),
        }));
      }
      draft.athletes.forEach((old, i) => {
        const to = clean(values[`a${i}`]);
        if (to && to !== old) renameAthlete(old, to);
      });
    } else if (editor.kind === "extra") {
      const from = editor.name;
      if (name && name.toLowerCase() !== from.toLowerCase()) {
        const fn = (w: Workout) => renameExtraIn(w, from, name);
        const store = useWorkoutStore.getState();
        if (!confirmEverywhere(fn, `"${from}" por "${name}"`)) return;
        setDraft((prev) => fn(prev));
        store.renameCustomExtra(from, name);
        store.mapWorkouts(fn);
      }
    } else if (editor.kind === "core") {
      const i = editor.index;
      if (name) setDraft((prev) => ({ ...prev, core: prev.core.map((r, k) => (k === i ? { ...r, exercise: name } : r)) }));
    } else if (editor.kind === "cardio") {
      const i = editor.index;
      if (name) setDraft((prev) => ({ ...prev, cardio: prev.cardio.map((r, k) => (k === i ? { ...r, kind: name } : r)) }));
    } else if (editor.kind === "note") {
      const from = editor.name;
      const to = name.toLocaleLowerCase("pt-BR");
      if (to && to !== from.toLowerCase()) {
        const fn = (w: Workout) => renameNoteIn(w, from, to);
        if (!confirmEverywhere(fn, `"${from}" por "${to}"`)) return;
        renameRememberedNote(from, to);
        setRemembered(readRememberedNotes());
        setDraft((prev) => ({
          ...prev,
          machineLoads: removeDuplicateMachines(renameLoad(prev.machineLoads, from, to)),
        }));
        useWorkoutStore.getState().mapWorkouts(fn);
      }
    } else if (editor.kind === "cardiokind") {
      const from = editor.name;
      if (name && name.toLowerCase() !== from.toLowerCase()) {
        const fn = (w: Workout) => renameCardioIn(w, from, name);
        if (!confirmEverywhere(fn, `"${from}" por "${name}"`)) return;
        renameRememberedCardio(from, name);
        setRememberedCardio(readRememberedCardio());
        setDraft((prev) => fn(prev));
        useWorkoutStore.getState().mapWorkouts(fn);
      }
    }
    setEditor(null);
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

  // Timers, numa caixa so mas separados:
  //  - Treino: iniciar / encerrar. O relogio conta o treino inteiro (o descanso ja
  //    esta dentro). Ao encerrar, o tempo vai para a Duracao.
  //  - Descanso: contagem regressiva com iniciar / encerrar, mais e menos (de 15 em
  //    15s) e volume do alarme. O descanso realmente usado fica gravado no treino
  //    (restMin) para o Painel. So conta enquanto esta tela fica aberta.
  const saved = initialTimers;
  // Rascunho salvo pela versao anterior (timer unico): converte para os campos atuais.
  const fromOld = saved?.phase !== undefined;
  const oldTotal = (saved?.trainMs ?? 0) + (saved?.restMs ?? 0);
  const [timerRunning, setTimerRunning] = useState(
    fromOld ? saved?.phase !== "idle" : (saved?.timerRunning ?? false),
  );
  const [timerStart, setTimerStart] = useState<number | null>(
    fromOld ? (saved?.phase !== "idle" ? Date.now() - oldTotal : null) : (saved?.timerStart ?? null),
  );
  const [timerFinalMs, setTimerFinalMs] = useState<number | null>(
    fromOld ? (saved?.phase === "idle" && oldTotal > 0 ? oldTotal : null) : (saved?.timerFinalMs ?? null),
  );
  const [restUsedMs, setRestUsedMs] = useState(fromOld ? (saved?.restMs ?? 0) : (saved?.restUsedMs ?? 0));
  const [, setTimerTick] = useState(0);
  // Tempo anterior: o ultimo encerrado (ou o ja salvo no treino em edicao).
  const [prevMs, setPrevMs] = useState(saved?.prevMs ?? (previousTime?.durationMin ?? 0) * 60000);
  const [prevRestMs, setPrevRestMs] = useState(saved?.prevRestMs ?? (previousTime?.restMin ?? 0) * 60000);
  const canResume = prevMs > 0 && prevMs < TIMER_MAX_MS;

  function trainElapsed(now = Date.now()) {
    return timerRunning && timerStart ? Math.min(now - timerStart, TIMER_MAX_MS) : (timerFinalMs ?? 0);
  }

  // Descanso (declarado antes porque o encerrar do treino tambem fecha o descanso).
  const REST_DEFAULT_SECONDS = 60;
  const REST_STEP_SECONDS = 15;
  const REST_MIN_SECONDS = 15;
  const REST_MAX_SECONDS = 600;
  const [restSeconds, setRestSeconds] = useState(saved?.restSeconds ?? REST_DEFAULT_SECONDS);
  const [restRunning, setRestRunning] = useState(saved?.restRunning ?? false);
  const [restEndAt, setRestEndAt] = useState<number | null>(saved?.restEndAt ?? null);
  const [restStartedAt, setRestStartedAt] = useState<number | null>(saved?.restStartedAt ?? null);
  const [, setRestTick] = useState(0);
  const [restVolume, setRestVolume] = useState(readRestVolume);
  const restPreviewTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Descanso usado ate agora (fechado + trecho em andamento, que vai ate o fim da contagem). */
  function restUsedNow(now = Date.now()) {
    const seg =
      restRunning && restStartedAt ? Math.max(0, Math.min(now, restEndAt ?? now) - restStartedAt) : 0;
    return restUsedMs + seg;
  }

  function timeFields(totalMs: number, restMs: number) {
    const total = Math.min(TIMER_MAX_MS, totalMs);
    return {
      durationMin: Math.max(0, Math.round(total / 60000)),
      restMin: Math.max(0, Math.round(Math.min(restMs, total) / 60000)),
    };
  }

  /** Fecha a contagem do descanso (acumulando o que foi usado). */
  function closeRest(now = Date.now()) {
    if (restRunning) {
      setRestUsedMs(restUsedNow(now));
      setRestRunning(false);
      setRestEndAt(null);
      setRestStartedAt(null);
    }
  }

  // Esqueceu o treino ligado: passou de 3h, ele para sozinho em 3h exatas e deixa esse
  // tempo na Duracao. Vale tambem ao reabrir um rascunho salvo.
  useEffect(() => {
    if (!timerRunning || !timerStart) return;
    const finishIfDue = () => {
      if (Date.now() - timerStart < TIMER_MAX_MS) return false;
      const rest = restUsedNow(timerStart + TIMER_MAX_MS);
      setTimerRunning(false);
      setTimerStart(null);
      setTimerFinalMs(TIMER_MAX_MS);
      setRestUsedMs(rest);
      setRestRunning(false);
      setRestEndAt(null);
      setRestStartedAt(null);
      setDurationError("");
      setDraft((prev) => ({ ...prev, ...timeFields(TIMER_MAX_MS, rest) }));
      toast.info("O timer de treino parou em 3h e a duração ficou em 3h.");
      return true;
    };
    if (finishIfDue()) return;
    const id = setInterval(() => {
      if (!finishIfDue()) setTimerTick((t) => t + 1);
    }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timerRunning, timerStart]);

  const timerElapsedMs = trainElapsed();

  function handleTimerToggle() {
    const now = Date.now();
    if (timerRunning) {
      // Encerrar: o tempo vai para a Duracao e o descanso em andamento tambem fecha.
      const elapsed = trainElapsed(now);
      const rest = restUsedNow(now);
      closeRest(now);
      setTimerRunning(false);
      setTimerStart(null);
      setTimerFinalMs(elapsed);
      setPrevMs(elapsed);
      setPrevRestMs(rest);
      setDurationError("");
      patch(timeFields(elapsed, rest));
    } else {
      setTimerStart(now);
      setTimerFinalMs(null);
      setRestUsedMs(0);
      setTimerRunning(true);
    }
  }

  /** Volta ao tempo anterior e segue contando dele (soma o que ja rodou desde o reinicio). */
  function resumePrevious() {
    const now = Date.now();
    setTimerStart(now - (prevMs + (timerRunning ? trainElapsed(now) : 0)));
    setTimerFinalMs(null);
    setRestUsedMs(prevRestMs + (timerRunning ? restUsedMs : 0));
    setTimerRunning(true);
    setPrevMs(0);
    setDurationError("");
  }

  useEffect(() => {
    onSnapshot?.({
      workout: draft,
      timers: {
        timerRunning,
        timerStart,
        timerFinalMs,
        restSeconds,
        restRunning,
        restEndAt,
        restStartedAt,
        restUsedMs,
        prevMs,
        prevRestMs,
      },
    });
  }, [
    onSnapshot,
    draft,
    timerRunning,
    timerStart,
    timerFinalMs,
    restSeconds,
    restRunning,
    restEndAt,
    restStartedAt,
    restUsedMs,
    prevMs,
    prevRestMs,
  ]);

  useEffect(() => {
    if (!restRunning || !restEndAt) return;
    const id = setInterval(() => {
      if (Date.now() >= restEndAt) {
        // acabou a contagem: soma o descanso inteiro, apita e para
        setRestUsedMs((used) => used + Math.max(0, restEndAt - (restStartedAt ?? restEndAt)));
        setRestRunning(false);
        setRestEndAt(null);
        setRestStartedAt(null);
        playRestBeep(restVolume);
      } else {
        setRestTick((t) => t + 1);
      }
    }, 250);
    return () => clearInterval(id);
  }, [restRunning, restEndAt, restStartedAt, restVolume]);

  function handleRestVolumeChange(next: number) {
    const clamped = Math.min(1, Math.max(0, next));
    setRestVolume(clamped);
    try {
      localStorage.setItem(REST_VOLUME_KEY, String(clamped));
    } catch {
      // Privado/sem espaco: so nao salva a preferencia pra proxima vez.
    }
    if (restPreviewTimeout.current) clearTimeout(restPreviewTimeout.current);
    restPreviewTimeout.current = setTimeout(() => playRestBeep(clamped), 150);
  }

  const restRemainingMs =
    restRunning && restEndAt ? Math.max(0, restEndAt - Date.now()) : restSeconds * 1000;

  function handleRestStart() {
    if (restRunning) return;
    const now = Date.now();
    setRestStartedAt(now);
    setRestEndAt(now + restSeconds * 1000);
    setRestRunning(true);
  }

  function handleRestStop() {
    // Encerrar: cancela a contagem e volta para o tempo configurado.
    closeRest();
  }

  function adjustRest(deltaSeconds: number) {
    if (restRunning) {
      setRestEndAt((prev) =>
        Math.max(Date.now() + 1000, (prev ?? Date.now()) + deltaSeconds * 1000),
      );
    } else {
      setRestSeconds((v) =>
        Math.max(REST_MIN_SECONDS, Math.min(REST_MAX_SECONDS, v + deltaSeconds)),
      );
    }
  }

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
    if (timerRunning) {
      // treino ainda cronometrando: o total dele vale como duracao
      const fields = timeFields(trainElapsed(), restUsedNow());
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
      {/* Data: caixa fina, o nome e a data na mesma linha */}
      <label className="stat-tile flex items-center gap-3 px-4">
        <span className="text-[18px] font-medium text-faint">Data</span>
        <Input
          type="date"
          required
          value={draft.date}
          onChange={(e) => patch({ date: e.target.value })}
          className="h-12 flex-1 !rounded-none !bg-transparent px-0 !shadow-none"
        />
      </label>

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
            <div className="relative">
              <div className="min-w-0">
                <Segmented
                  large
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
                  className="btn-3d absolute -right-1 -top-3 z-10 flex size-9 items-center justify-center !rounded-full"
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
          large
          value={draft.intensity}
          onChange={(intensity: Intensity) => patch({ intensity })}
          options={(Object.keys(INTENSITY_LABEL) as Intensity[]).map((value) => ({
            value,
            label: INTENSITY_LABEL[value],
          }))}
        />
      </Field>

      <Field label="Atletas">
        <div className="stat-tile flex flex-wrap gap-1.5 p-1.5">
          {athleteOptions.map((name) => {
            const on = draft.athletes.includes(name);
            return (
              <button
                key={name}
                type="button"
                data-on={on}
                onClick={() => toggleAthlete(name)}
                className="seg-item min-h-[42px] flex-1 px-4 font-display text-[21px] font-medium"
              >
                {name}
              </button>
            );
          })}
          <button
            type="button"
            onClick={handleNewAthlete}
            className="seg-item inline-flex min-h-[42px] flex-1 items-center justify-center gap-1 px-4 font-display text-[21px] font-medium"
          >
            <Plus className="size-5" />
            Novo
          </button>
        </div>
      </Field>

      <div className="space-y-1.5">
        <Label>Timer</Label>
        {/* Uma caixa 3D so, com duas partes separadas: treino (em cima) e descanso (embaixo). */}
        <div className="stat-tile overflow-hidden">
          <div className="px-4 py-3">
            <p className="text-[18px] font-medium uppercase tracking-widest text-faint">Treino</p>
            <div className="mt-0.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-display text-4xl leading-none tabular-nums tracking-tight text-foreground">
                  {formatStopwatch(timerElapsedMs)}
                </p>
                <p className="mt-1 whitespace-nowrap text-[20px] leading-tight text-faint">
                  {timerRunning ? "Contando…" : timerFinalMs !== null ? "Encerrado" : "Toque p/ iniciar"}
                </p>
              </div>
              <button
                type="button"
                onClick={handleTimerToggle}
                aria-label={timerRunning ? "Encerrar treino" : "Iniciar treino"}
                className={cn(
                  "flex size-12 shrink-0 items-center justify-center rounded-full transition-colors duration-150",
                  timerRunning ? "bg-danger text-background" : "bg-ok text-background",
                )}
              >
                {timerRunning ? (
                  <Square className="size-6" fill="currentColor" />
                ) : (
                  <Play className="size-7 translate-x-0.5" fill="currentColor" />
                )}
              </button>
            </div>
            {canResume && (
              <button
                type="button"
                onClick={resumePrevious}
                className="btn-3d mt-2 flex min-h-11 w-full items-center justify-center gap-2 px-3 text-[18px] font-medium"
              >
                <RotateCcw className="size-4 shrink-0" />
                Voltar ao tempo anterior ({formatStopwatch(prevMs)})
              </button>
            )}
          </div>

          <div className="border-t border-border/70 px-4 py-3">
            <p className="text-[18px] font-medium uppercase tracking-widest text-faint">Descanso</p>
            <div className="mt-0.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p
                  className={cn(
                    "font-display text-4xl leading-none tabular-nums tracking-tight",
                    restRunning ? "text-warn" : "text-foreground",
                  )}
                >
                  {formatStopwatch(restRemainingMs)}
                </p>
                <p className="mt-1 whitespace-nowrap text-[20px] leading-tight text-faint">
                  {restRunning ? "Descansando…" : "Toque p/ iniciar"}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  onClick={handleRestStart}
                  disabled={restRunning}
                  aria-label="Iniciar descanso"
                  className="flex size-12 items-center justify-center rounded-full bg-ok text-background transition-opacity duration-150 disabled:opacity-35"
                >
                  <Play className="size-7 translate-x-0.5" fill="currentColor" />
                </button>
                <button
                  type="button"
                  onClick={handleRestStop}
                  disabled={!restRunning}
                  aria-label="Encerrar descanso"
                  className="flex size-12 items-center justify-center rounded-full bg-danger text-background transition-opacity duration-150 disabled:opacity-35"
                >
                  <Square className="size-6" fill="currentColor" />
                </button>
              </div>
            </div>

            <div className="mt-3 flex items-center gap-3">
              <button
                type="button"
                aria-label="Diminuir tempo de descanso"
                onClick={() => adjustRest(-REST_STEP_SECONDS)}
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-danger text-background active:brightness-90"
              >
                <ChevronDown className="size-6" strokeWidth={3} />
              </button>
              <button
                type="button"
                aria-label="Aumentar tempo de descanso"
                onClick={() => adjustRest(REST_STEP_SECONDS)}
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-ok text-background active:brightness-90"
              >
                <ChevronUp className="size-6" strokeWidth={3} />
              </button>
              <p className="flex-1 text-center text-[20px] tabular-nums leading-tight text-faint">
                {restRunning
                  ? "ajustar o que falta"
                  : `tempo: ${formatStopwatch(restSeconds * 1000)}`}
              </p>
            </div>

            <div className="mt-3 flex items-center gap-3">
              <Volume2 className="size-5 shrink-0 text-faint" />
              <input
                type="range"
                min={0}
                max={100}
                step={10}
                value={Math.round(restVolume * 100)}
                onChange={(e) => handleRestVolumeChange(Number(e.target.value) / 100)}
                aria-label="Volume do alarme do descanso"
                className="h-2 flex-1 cursor-pointer appearance-none rounded-full bg-border accent-ok [&::-moz-range-thumb]:size-7 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-ok [&::-webkit-slider-thumb]:size-7 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-ok"
              />
              <span className="w-14 shrink-0 text-right text-[20px] tabular-nums text-faint">
                {Math.round(restVolume * 100)}%
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <div className="fuse-row">
          <Fuse label="Duração (min)">
            <NumberField
              bare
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
          </Fuse>
          <Fuse label="Aparelhos">
            <NumberField bare min={0} max={20} value={draft.machines} onChange={(v) => patch({ machines: v })} />
          </Fuse>
        </div>
        {draft.durationMin > 0 ? (
          <p className="text-[24px] tabular-nums text-faint">{formatDuration(draft.durationMin)}</p>
        ) : cardioTotal > 0 ? (
          <p className="text-[24px] text-faint">Vale o tempo do cardio: {formatDuration(cardioTotal)}</p>
        ) : null}
        <div className="fuse-row">
          <Fuse label="Séries">
            <NumberField bare min={0} max={10} value={draft.sets} onChange={(v) => patch({ sets: v })} />
          </Fuse>
          <Fuse label="Repetições">
            <NumberField bare min={0} max={50} value={draft.reps} onChange={(v) => patch({ reps: v })} />
          </Fuse>
        </div>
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
            {[...machines].reverse().map((name) => {
              const everyone = draft.athletes.length > 0 ? draft.athletes : ["Atleta"];
              const names = everyone.filter((a) => !isSkipped(draft.machineLoads, name, a));
              const out = everyone.filter((a) => isSkipped(draft.machineLoads, name, a));
              return (
                <div key={name} className="stat-tile space-y-2 p-3">
                  <div className="flex items-center gap-2">
                    <p className="min-w-0 break-words font-display text-[26px] leading-tight text-foreground">{name}</p>
                    <button
                      type="button"
                      onClick={() => setEditor({ kind: "machine", name })}
                      aria-label={`Editar ${name}`}
                      title="Editar aparelho e atletas"
                      className="btn-3d flex size-9 shrink-0 items-center justify-center"
                    >
                      <Pencil className="size-4" />
                    </button>
                  </div>
                  {names.map((athlete) => {
                    const entry = getLoadEntry(draft.machineLoads, name, athlete);
                    return (
                      <div key={athlete} className="space-y-2">
                        {draft.athletes.length > 0 && (
                          <p className="font-display text-[24px] leading-tight text-muted-foreground">{athlete}</p>
                        )}
                        {/* mesma estrutura de "Pesos e outros treinos": séries, repetições, peso e remover */}
                        <div className="grid grid-cols-2 gap-2">
                          <Fuse label="Séries">
                            <NumberField
                              bare
                              min={0}
                              max={20}
                              value={entry?.sets ?? draft.sets}
                              aria-label={`Séries de ${athlete} em ${name}`}
                              onChange={(v) => patch({ machineLoads: patchLoad(draft.machineLoads, name, athlete, { sets: v || undefined }) })}
                            />
                          </Fuse>
                          <Fuse label="Repetições">
                            <NumberField
                              bare
                              min={0}
                              max={100}
                              value={entry?.reps ?? draft.reps}
                              aria-label={`Repetições de ${athlete} em ${name}`}
                              onChange={(v) => patch({ machineLoads: patchLoad(draft.machineLoads, name, athlete, { reps: v || undefined }) })}
                            />
                          </Fuse>
                          <Fuse label="Peso">
                            <DecimalField
                              bare
                              value={entry?.kg ?? 0}
                              max={500}
                              step={2.5}
                              aria-label={`Peso em kg de ${athlete} em ${name}`}
                              onChange={(kg) => patch({ machineLoads: setLoad(draft.machineLoads, name, athlete, kg) })}
                            />
                          </Fuse>
                          <button
                            type="button"
                            data-danger="true"
                            onClick={() =>
                              draft.athletes.length > 0 ? removeAthleteFromMachine(name, athlete) : removeMachine(name)
                            }
                            aria-label={draft.athletes.length > 0 ? `Tirar ${athlete} de ${name}` : `Excluir ${name}`}
                            className="btn-3d flex items-center justify-center gap-2 text-[22px]"
                          >
                            <Trash2 className="size-6" />
                            Remover
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {out.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {out.map((athlete) => (
                        <button
                          key={athlete}
                          type="button"
                          onClick={() =>
                            patch({ machineLoads: setSkipped(draft.machineLoads, name, athlete, false) })
                          }
                          className="inline-flex min-h-9 items-center gap-1 rounded-full border border-dashed border-border px-3 text-[18px] font-medium text-muted-foreground"
                        >
                          <Plus className="size-4" />
                          {athlete}
                        </button>
                      ))}
                      {names.length === 0 && (
                        <button
                          type="button"
                          data-danger="true"
                          onClick={() => removeMachine(name)}
                          aria-label={`Excluir ${name}`}
                          className="btn-3d ml-auto flex size-9 items-center justify-center"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      )}
                    </div>
                  )}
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
        onEdit={(label) => setEditor({ kind: "note", name: label })}
        isSelected={(n) => machines.some((m) => m.toLowerCase() === n.toLowerCase())}
        onToggle={toggleNote}
        onAdd={{
          onAdd: () => {
            const name = window.prompt("Nome do novo aparelho")?.trim();
            if (!name) return;
            patch({ machineLoads: touchMachines(draft.machineLoads, [name]) });
          },
        }}
        emptyText="Nada guardado ainda. O que você escrever e salvar aparece aqui da próxima vez."
      />
      <SuggestionSheet
        open={extrasSheet}
        onClose={() => setExtrasSheet(false)}
        title="Pesos e outros treinos"
        hint="Toque para incluir ou tirar deste treino, em ordem alfabética"
        options={[...extraOptions]
          .sort((a, b) => a.localeCompare(b, "pt-BR"))
          .map((label) => ({
            label,
            deletable: !(EXTRA_BASE_OPTIONS as readonly string[]).some((b) => b.toLowerCase() === label.toLowerCase()),
          }))}
        isSelected={(n) => extraItems.some((p) => p.name.toLowerCase() === n.toLowerCase())}
        onToggle={toggleExtra}
        onDelete={(label) => {
          if (!window.confirm(`Tirar "${label}" do histórico? Os treinos já salvos continuam com ele.`)) return;
          removeExtraType(label);
          if (extraItems.some((p) => p.name.toLowerCase() === label.toLowerCase())) toggleExtra(label);
        }}
        onAdd={{ onAdd: handleNewExtraType }}
        emptyText="Nada guardado ainda."
      />

      <Field label="Pesos e outros treinos">
        <button
          type="button"
          onClick={() => setExtrasSheet(true)}
          className="flex min-h-11 items-center gap-1.5 rounded-full px-4 text-[20px] font-medium text-accent ring-1 ring-accent/50"
        >
          <History className="size-5" />
          Histórico
        </button>

        {extraGroups.length > 0 && (
          <div className="mt-3 space-y-4">
            {extraGroups.map((rows) => {
              const name = rows[0].item.name;
              const split = rows.length > 1;
              const isBase = (EXTRA_BASE_OPTIONS as readonly string[]).some((b) => b.toLowerCase() === name.toLowerCase());
              return (
                <div key={name} className="stat-tile space-y-3 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 break-words font-display text-[26px] leading-tight text-foreground">{name}</p>
                    {!isBase && (
                      <button
                        type="button"
                        onClick={() => setEditor({ kind: "extra", name })}
                        aria-label={`Corrigir o nome de ${name}`}
                        title="Corrigir o nome"
                        className="btn-3d flex size-11 shrink-0 items-center justify-center"
                      >
                        <Pencil className="size-5" />
                      </button>
                    )}
                  </div>
                  <div className="space-y-3">
                    {rows.map(({ item, index }, i) => (
                      <div key={index} className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <Fuse label="Séries">
                            <NumberField
                              bare
                              min={0}
                              max={10}
                              value={item.sets}
                              aria-label={`Séries de ${name}${split ? ` ${i + 1}` : ""}`}
                              onChange={(v) => updateExtraAt(index, { sets: v })}
                            />
                          </Fuse>
                          <Fuse label="Repetições">
                            <NumberField
                              bare
                              min={0}
                              max={50}
                              value={item.reps}
                              aria-label={`Repetições de ${name}${split ? ` ${i + 1}` : ""}`}
                              onChange={(v) => updateExtraAt(index, { reps: v })}
                            />
                          </Fuse>
                          <Fuse label="Peso">
                            <DecimalField
                              bare
                              value={item.weight ?? 0}
                              max={500}
                              step={2.5}
                              aria-label={`Peso em kg de ${name}${split ? ` ${i + 1}` : ""}`}
                              onChange={(v) => updateExtraAt(index, { weight: v > 0 ? v : undefined })}
                            />
                          </Fuse>
                          <button
                            type="button"
                            data-danger="true"
                            onClick={() => removeExtraAt(index)}
                            aria-label={`Remover ${name}${item.athlete ? ` de ${item.athlete}` : ""}`}
                            className="btn-3d flex items-center justify-center gap-2 text-[22px]"
                          >
                            <Trash2 className="size-6" />
                            Remover
                          </button>
                        </div>
                        {draft.athletes.length > 1 && (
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
                        )}
                      </div>
                    ))}
                  </div>
                  {draft.athletes.length > 1 && rows.length < draft.athletes.length && (
                    <button
                      type="button"
                      onClick={() => addExtraAthleteRow(name)}
                      className="inline-flex min-h-11 items-center gap-1 rounded-full border border-dashed border-border px-4 text-[21px] font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground"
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
          <div className="space-y-3">
            {draft.core.map((row, index) => {
              const setRow = (change: Partial<(typeof draft.core)[number]>) => {
                const next = [...draft.core];
                next[index] = { ...row, ...change };
                patch({ core: next });
              };
              return (
                <div key={index} className="stat-tile space-y-2 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 break-words font-display text-[26px] leading-tight text-foreground">
                      {row.exercise || "Sem nome"}
                    </p>
                    <div className="flex shrink-0 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditor({ kind: "core", index })}
                        aria-label={`Editar ${row.exercise || "core"}`}
                        title="Editar"
                        className="btn-3d flex size-11 items-center justify-center"
                      >
                        <Pencil className="size-5" />
                      </button>
                      <button
                        type="button"
                        data-danger="true"
                        onClick={() => patch({ core: draft.core.filter((_, i) => i !== index) })}
                        aria-label="Remover core"
                        title="Excluir"
                        className="btn-3d flex size-11 items-center justify-center"
                      >
                        <Trash2 className="size-5" />
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Fuse label="Séries">
                      <NumberField bare min={0} max={20} value={row.sets} onChange={(v) => setRow({ sets: v })} />
                    </Fuse>
                    <Fuse label="Repetições">
                      <NumberField bare min={0} max={100} value={row.reps} onChange={(v) => setRow({ reps: v })} />
                    </Fuse>
                    <Fuse label="Peso">
                      <DecimalField
                        bare
                        value={row.weight ?? 0}
                        max={500}
                        step={2.5}
                        aria-label={`Peso em kg de ${row.exercise || "core"}`}
                        onChange={(v) => setRow({ weight: v > 0 ? v : undefined })}
                      />
                    </Fuse>
                  </div>
                  {draft.athletes.length > 1 && (
                    <Segmented
                      value={row.athlete ?? "todos"}
                      onChange={(athlete: string) => setRow({ athlete: athlete === "todos" ? undefined : athlete })}
                      options={[
                        { value: "todos", label: "Ambos" },
                        ...draft.athletes.map((a) => ({ value: a, label: a })),
                      ]}
                    />
                  )}
                </div>
              );
            })}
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
          <div className="space-y-3">
            {draft.cardio.map((row, index) => {
              const setRow = (change: Partial<(typeof draft.cardio)[number]>) => {
                const next = [...draft.cardio];
                next[index] = { ...row, ...change };
                patch({ cardio: next });
              };
              return (
                <div key={index} className="stat-tile space-y-2 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 break-words font-display text-[26px] leading-tight text-foreground">
                      {row.kind || "Sem nome"}
                    </p>
                    <div className="flex shrink-0 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setCardioPick(index)}
                        aria-label="Histórico de cardio"
                        title="Histórico de cardio"
                        className="btn-3d flex size-11 items-center justify-center text-accent"
                      >
                        <History className="size-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditor({ kind: "cardio", index })}
                        aria-label={`Editar ${row.kind || "cardio"}`}
                        title="Editar"
                        className="btn-3d flex size-11 items-center justify-center"
                      >
                        <Pencil className="size-5" />
                      </button>
                      <button
                        type="button"
                        data-danger="true"
                        onClick={() => patch({ cardio: draft.cardio.filter((_, i) => i !== index) })}
                        aria-label="Remover cardio"
                        title="Excluir"
                        className="btn-3d flex size-11 items-center justify-center"
                      >
                        <Trash2 className="size-5" />
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Fuse label="Tempo (min)">
                      <NumberField bare min={0} max={300} step={5} value={row.minutes} onChange={(v) => setRow({ minutes: v })} />
                    </Fuse>
                    <Fuse label="Peso">
                      <DecimalField
                        bare
                        value={row.weight ?? 0}
                        max={500}
                        step={1}
                        aria-label={`Peso em kg de ${row.kind || "cardio"}`}
                        onChange={(v) => setRow({ weight: v > 0 ? v : undefined })}
                      />
                    </Fuse>
                  </div>
                  {draft.athletes.length > 1 && (
                    <Segmented
                      value={row.athlete ?? "todos"}
                      onChange={(athlete: string) => setRow({ athlete: athlete === "todos" ? undefined : athlete })}
                      options={[
                        { value: "todos", label: "Ambos" },
                        ...draft.athletes.map((a) => ({ value: a, label: a })),
                      ]}
                    />
                  )}
                </div>
              );
            })}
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
          onEdit={(label) => setEditor({ kind: "cardiokind", name: label })}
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

      <EditSheet
        open={editor !== null}
        title={editorTitle()}
        hint={editorHint()}
        fields={editorFields()}
        onSave={saveEditor}
        onClose={() => setEditor(null)}
      />

      <div className="sticky bottom-0 -mx-5 mt-2 flex gap-2 border-t border-border bg-background/95 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-md">
        <Button
          type="button"
          variant="secondary"
          className="h-14 flex-1 px-2 text-[21px]"
          onClick={onCancel}
        >
          Cancelar
        </Button>
        <Button type="submit" className="h-14 flex-1 px-2 text-[21px]">
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/**
 * Botao integral: uma caixa so, com o nome numa faixa mais escura em cima e o
 * campo (numero, peso...) numa faixa mais clara embaixo, na mesma paleta.
 */
function Fuse({
  label,
  children,
  className,
  large,
}: {
  label: string;
  children: ReactNode;
  className?: string;
  /** Nome maior (nome do atleta nos cartoes de peso). */
  large?: boolean;
}) {
  return (
    <div className={cn("fuse", className)} data-size={large ? "lg" : undefined}>
      <span className="fuse-label">{label}</span>
      <div>{children}</div>
    </div>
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
  large,
}: {
  large?: boolean;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
  isDisabled?: (value: T) => boolean;
}) {
  return (
    <div className="stat-tile grid grid-cols-3 gap-1 p-1.5">
      {options.map((opt) => {
        const on = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            disabled={isDisabled?.(opt.value)}
            data-on={on}
            onClick={() => onChange(opt.value)}
            className={cn(
              "seg-item font-medium disabled:opacity-35",
              large ? "min-h-[45px] font-display text-[20px]" : "min-h-[42px] text-[24px]",
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
