export type Intensity = "forte" | "medio" | "leve";
export type Focus = "pernas" | "bracos" | "outro";

export type CoreSet = {
  exercise: string;
  sets: number;
  reps: number;
  /** Peso usado, em kg (opcional). */
  weight?: number;
  athlete?: string;
};

export type CardioSet = {
  kind: string;
  minutes: number;
  /** Peso/carga usada, em kg (opcional): em alguns cardios a carga influencia. */
  weight?: number;
  athlete?: string;
};

/** Carga usada em um aparelho, por atleta: { name: "abdução quadril", loads: [{ athlete: "Geovanil", kg: 20 }] }. */
export type MachineLoad = {
  name: string;
  /** sets/reps: séries e repetições deste atleta neste aparelho (sem isso vale o do treino). */
  loads: { athlete: string; kg: number; sets?: number; reps?: number }[];
  /** Atletas tirados deste aparelho (não fizeram o exercício). */
  skip?: string[];
};

export type Workout = {
  id: string;
  date: string;
  focus: Focus;
  focusLabel: string;
  athletes: string[];
  durationMin: number;
  intensity: Intensity;
  machines: number;
  sets: number;
  reps: number;
  muscleGroups: string[];
  extras: string;
  core: CoreSet[];
  cardio: CardioSet[];
  notes: string;
  /** Peso (kg) usado em cada aparelho citado nas notas, por atleta. */
  machineLoads?: MachineLoad[];
  /** Minutos de descanso dentro da duracao (do timer unico). */
  restMin?: number;
  createdAt: string;
};

export const FOCUS_LABEL: Record<Focus, string> = {
  pernas: "Pernas",
  bracos: "Braços",
  outro: "Outro",
};

export const FOCUS_ORDER: Focus[] = ["pernas", "bracos", "outro"];

/**
 * Focos de um treino. O primeiro fica em `focus` (e e o que a nuvem guarda como
 * foco principal); com "Mais um foco" o rotulo vira "Pernas + Braços". Cada foco
 * pode ser de um atleta so ("Pernas [Geovanil] + Braços [Vânia]"): dois treinos
 * diferentes no mesmo dia. Sem colchetes vale para todos. Treino antigo ou com
 * rotulo que nao bate so tem o foco principal.
 */
export type FocusPart = { focus: Focus; athletes: string[] | null };

const normName = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

export function workoutFocusParts(w: { focus: Focus; focusLabel: string }): FocusPart[] {
  const parts: FocusPart[] = [];
  for (const raw of w.focusLabel.split(" + ")) {
    const m = raw.trim().match(/^(.*?)\s*\[(.*)\]$/);
    const label = (m ? m[1] : raw).trim();
    const focus = FOCUS_ORDER.find((f) => FOCUS_LABEL[f] === label);
    if (!focus || parts.some((p) => p.focus === focus)) continue;
    const athletes = m
      ? m[2]
          .split(",")
          .map((a) => a.trim())
          .filter(Boolean)
      : [];
    parts.push({ focus, athletes: athletes.length > 0 ? athletes : null });
  }
  return parts.length > 0 && parts[0].focus === w.focus ? parts : [{ focus: w.focus, athletes: null }];
}

export function formatFocusParts(parts: FocusPart[]): string {
  return parts
    .map((p) => `${FOCUS_LABEL[p.focus]}${p.athletes && p.athletes.length > 0 ? ` [${p.athletes.join(", ")}]` : ""}`)
    .join(" + ");
}

/** Os focos do treino (sem repetir), para quem so precisa saber quais foram. */
export function workoutFoci(w: { focus: Focus; focusLabel: string }): Focus[] {
  return workoutFocusParts(w).map((p) => p.focus);
}

/** Os focos que valem para um atleta (os dele e os de todos). */
export function fociForAthlete(w: { focus: Focus; focusLabel: string }, athlete: string): FocusPart[] {
  const parts = workoutFocusParts(w);
  const mine = parts.filter((p) => !p.athletes || p.athletes.some((a) => normName(a) === normName(athlete)));
  return mine.length > 0 ? mine : [{ focus: parts[0].focus, athletes: null }];
}

/** "Pernas [Geovanil] + Braços [Vânia]" -> "Pernas (Geovanil) + Braços (Vânia)" para mostrar na tela. */
export function displayFocusLabel(label: string): string {
  return label.replace(/\s*\[(.*?)\]/g, " ($1)");
}

export const INTENSITY_LABEL: Record<Intensity, string> = {
  forte: "Forte",
  medio: "Médio",
  leve: "Leve",
};

export const DEFAULT_ATHLETES = ["Geovanil", "Vânia"] as const;

/** Menu fixo de "Outros treinos" (campo Extra), antes de custom types. */
export const EXTRA_BASE_OPTIONS = ["Pesos", "Flexão", "Outros"] as const;
