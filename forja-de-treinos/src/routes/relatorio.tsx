import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Printer } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Line,
  LineChart,
  XAxis,
  YAxis,
} from "recharts";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { displayExtras, formatDuration, formatHours, formatWeekday, parseDate } from "@/lib/format";
import { forAthlete, norm } from "@/lib/athlete-view";
import {
  BODY_METRICS,
  bodySeries,
  latestFields,
  metricsWithLine,
  useBodyEntries,
  type BodyMetric,
} from "@/lib/body";
import { WrapTick } from "@/components/chart-kit";
import { workoutBlocks } from "@/lib/workout-lines";
import { MuscleFigure } from "@/components/muscle-figure";
import { Pie3D } from "@/components/pie3d";
import {
  athleteMonthly,
  COMPARE_METRICS,
  coreByExercise,
  coreWeekly,
  machineSeries,
  machinesWithLoads,
  restStats,
  loadProgress,
  monthVsPrevious,
  referenceDate,
} from "@/lib/compare";
import {
  HEAT_GRADIENT,
  IDLE_COLOR,
  heatColor,
  levelColor,
  activitiesIn,
  regionRatios,
  regionWeekly,
} from "@/lib/muscle-map";
import { buildReport } from "@/lib/report";
import {
  filterByPeriod,
  isPickablePeriod,
  PERIODS,
  periodOffsetLabel,
  type Period,
} from "@/lib/period";
import { computeStats, deltaPct } from "@/lib/stats";
import { displayFocusLabel, INTENSITY_LABEL } from "@/lib/types";
import { sortedWorkouts, useWorkoutStore } from "@/store/workouts";

export const Route = createFileRoute("/relatorio")({
  component: ReportPage,
  validateSearch: (
    search: Record<string, unknown>,
  ): { atleta?: string; periodo?: Period; ref?: number; dia?: string } => ({
    atleta: typeof search.atleta === "string" && search.atleta ? search.atleta : undefined,
    periodo:
      typeof search.periodo === "string" && PERIODS.some((p) => p.value === search.periodo)
        ? (search.periodo as Period)
        : undefined,
    ref: Number(search.ref) > 0 ? Math.floor(Number(search.ref)) : undefined,
    dia: typeof search.dia === "string" && /^\d{4}-\d{2}-\d{2}$/.test(search.dia) ? search.dia : undefined,
  }),
});

// A4 retrato: 794px de folha, 57px de margem => 680px de area util (= 180mm
// na impressao com margem de 15mm). Os graficos usam essa largura fixa, entao
// a previa na tela e o PDF saem identicos.
const SHEET = 794;
const PAD = 57;
const W = SHEET - PAD * 2;
const HALF = (W - 14) / 2;

const C = {
  ink: "#241f1a",
  muted: "#6b645c",
  faint: "#8a8175",
  line: "rgba(36,31,26,0.14)",
  grid: "rgba(36,31,26,0.09)",
  accent: "#b8511e",
  gold: "#b98a2c",
  green: "#4f6a49",
  paper: "#f4efe8",
};

// Uma cor por atleta, as mesmas do Painel (tom de papel).
const ATHLETE_COLORS = ["#b8511e", "#2a7a8c", "#93672c", "#4f6a49"];

const TICK = { fill: C.muted, fontSize: 10 };

function Card({
  title,
  subtitle,
  children,
  className = "",
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`report-avoid rounded-lg border border-[color:var(--rp-line)] bg-white p-3.5 ${className}`}
    >
      <h3 className="text-[13px] font-semibold leading-tight text-[color:var(--rp-ink)]">
        {title}
      </h3>
      {subtitle && <p className="mb-2 text-[10.5px] text-[color:var(--rp-muted)]">{subtitle}</p>}
      {children}
    </section>
  );
}

function SectionTitle({ n, children }: { n: string; children: ReactNode }) {
  return (
    <div className="report-avoid report-keep mb-3 mt-5 flex items-center gap-2.5">
      <span className="flex size-6 items-center justify-center rounded-full bg-[color:var(--rp-accent)] text-[11px] font-semibold text-white">
        {n}
      </span>
      <h2 className="font-display text-[18px] font-medium tracking-tight text-[color:var(--rp-ink)]">
        {children}
      </h2>
      <span className="h-px flex-1 bg-[color:var(--rp-line)]" />
    </div>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="report-avoid rounded-lg border border-[color:var(--rp-line)] bg-white px-3 py-2.5">
      <p className="text-[9.5px] font-semibold uppercase tracking-widest text-[color:var(--rp-muted)]">
        {label}
      </p>
      <p className="mt-1 font-display text-[22px] font-medium leading-none tabular-nums text-[color:var(--rp-ink)]">
        {value}
      </p>
      {hint && <p className="mt-1 text-[10px] text-[color:var(--rp-faint)]">{hint}</p>}
    </div>
  );
}

/** Evolucao corporal no PDF: ultimas medidas de cada atleta, "como me sinto" e a linha de cada medida. */
function BodyReportCard({ athlete }: { athlete?: string }) {
  const all = useBodyEntries();
  const entries = useMemo(
    () => (athlete ? all.filter((e) => norm(e.athlete) === norm(athlete)) : all),
    [all, athlete],
  );
  const athletes = useMemo(() => {
    const seen = new Map<string, string>();
    for (const e of [...entries].sort((a, b) => b.date.localeCompare(a.date))) {
      const label = e.athlete.trim();
      if (label && !seen.has(norm(label))) seen.set(norm(label), label);
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [entries]);
  const metrics = useMemo(() => metricsWithLine(entries), [entries]);
  if (athletes.length === 0) {
    return (
      <Card
        title="Evolução corporal"
        subtitle="Últimas medidas de cada atleta, como o corpo está respondendo e a evolução de cada medida"
      >
        <p className="text-[11px] leading-snug text-[color:var(--rp-muted)]">
          Nenhuma medida registrada ainda. No Painel, toque no + de “Evolução corporal” para anotar peso,
          medidas, energia, sono e como o corpo está respondendo; elas passam a aparecer aqui.
        </p>
      </Card>
    );
  }

  const text = (n: number) => String(n).replace(".", ",");
  const fields: { key: BodyMetric | "energy" | "sleepHours"; label: string; unit: string }[] = [
    ...BODY_METRICS.map((m) => ({ key: m.key, label: m.label, unit: m.unit })),
    { key: "energy", label: "Energia", unit: "/10" },
    { key: "sleepHours", label: "Sono", unit: "h" },
  ];

  return (
    <Card
      title="Evolução corporal"
      subtitle="Últimas medidas de cada atleta, como o corpo está respondendo e a evolução de cada medida"
      className="mt-3"
    >
      <div className="space-y-3">
        {athletes.map((name) => {
          const mine = entries.filter((e) => norm(e.athlete) === norm(name));
          const { fields: latest, feeling } = latestFields(mine);
          const lastDate = [...mine].sort((a, b) => b.date.localeCompare(a.date))[0]?.date;
          return (
            <div key={name} className="report-avoid rounded-lg bg-[#fdeee6] p-3">
              <div className="flex items-baseline justify-between gap-2">
                <p className="font-display text-[15px] font-medium">{name}</p>
                {lastDate && (
                  <p className="text-[9.5px] text-[color:var(--rp-muted)]">
                    Última: {lastDate.slice(8, 10)}/{lastDate.slice(5, 7)}/{lastDate.slice(0, 4)}
                  </p>
                )}
              </div>
              <div className="mt-2 grid grid-cols-4 gap-2">
                {fields.map((f) => {
                  const v = latest[f.key];
                  if (!v) return null;
                  const d = v.previous === null ? 0 : Math.round((v.value - v.previous) * 10) / 10;
                  return (
                    <div key={f.key} className="rounded-md bg-white px-2 py-1.5 text-center">
                      <p className="text-[8.5px] uppercase tracking-wider text-[color:var(--rp-muted)]">
                        {f.label}
                      </p>
                      <p className="font-display text-[14px] leading-tight tabular-nums">
                        {text(v.value)}
                        <span className="ml-0.5 text-[8.5px] text-[color:var(--rp-muted)]">{f.unit}</span>
                      </p>
                      {d !== 0 && (
                        <p className="text-[8.5px] tabular-nums text-[color:var(--rp-muted)]">
                          {d > 0 ? "▲" : "▼"} {text(Math.abs(d))}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
              {feeling && (
                <p className="mt-2 text-[10px] leading-snug text-[color:var(--rp-muted)]">
                  “{feeling.text}” · {feeling.date.slice(8, 10)}/{feeling.date.slice(5, 7)}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {metrics.length > 0 && (
        <div className="mt-3 grid grid-cols-2 gap-3">
          {BODY_METRICS.filter((m) => metrics.includes(m.key)).map((m) => {
            const series = bodySeries(entries, m.key);
            return (
              <div key={m.key} className="report-avoid">
                <p className="text-center text-[10.5px] font-semibold">
                  {m.label} <span className="font-normal text-[color:var(--rp-muted)]">({m.unit})</span>
                </p>
                <InlineLegend
                  items={series.athletes.map((name, i) => ({
                    color: ATHLETE_COLORS[i % ATHLETE_COLORS.length],
                    label: name,
                  }))}
                />
                <LineChart
                  width={HALF - 28}
                  height={120}
                  data={series.rows}
                  margin={{ top: 12, right: 12, left: 8, bottom: 0 }}
                >
                  <CartesianGrid vertical={false} stroke={C.grid} />
                  <XAxis
                    dataKey="label"
                    tick={TICK}
                    axisLine={false}
                    tickLine={false}
                    interval="preserveStartEnd"
                    minTickGap={22}
                  />
                  <YAxis hide domain={["dataMin - 1", "dataMax + 1"]} />
                  {series.athletes.map((name, i) => (
                    <Line
                      key={name}
                      type="monotone"
                      dataKey={name}
                      stroke={ATHLETE_COLORS[i % ATHLETE_COLORS.length]}
                      strokeWidth={2}
                      dot={{
                        r: 3,
                        fill: ATHLETE_COLORS[i % ATHLETE_COLORS.length],
                        stroke: "#fff",
                        strokeWidth: 1,
                      }}
                      connectNulls
                      isAnimationActive={false}
                    >
                      <LabelList
                        dataKey={name}
                        position="top"
                        fontSize={8}
                        fill={C.muted}
                        formatter={(v: number) => (v === null || v === undefined ? "" : text(v))}
                      />
                    </Line>
                  ))}
                </LineChart>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function InlineLegend({ items }: { items: { color: string; label: string }[] }) {
  return (
    <ul className="mb-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[10.5px]">
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full" style={{ background: it.color }} />
          <span className="text-[color:var(--rp-muted)]">{it.label}</span>
        </li>
      ))}
    </ul>
  );
}

function Legend({ items }: { items: { color: string; label: string; value?: string }[] }) {
  return (
    <ul className="space-y-1.5 text-[11.5px]">
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-2">
          <span className="size-2.5 rounded-full" style={{ background: it.color }} />
          <span className="text-[color:var(--rp-muted)]">{it.label}</span>
          {it.value && <span className="ml-auto font-medium tabular-nums">{it.value}</span>}
        </li>
      ))}
    </ul>
  );
}

function Heatmap({ data }: { data: ReturnType<typeof buildReport> }) {
  const cell = 15;
  const gap = 3;
  const left = 26;
  const top = 16;
  const width = left + data.heatCols * (cell + gap);
  const height = top + 7 * (cell + gap);
  const shade = (minutes: number) => {
    if (minutes <= 0) return "#ece6da";
    const t = Math.min(1, minutes / data.heatMax);
    if (t > 0.75) return "#8f3f14";
    if (t > 0.5) return C.accent;
    if (t > 0.25) return "#d98a58";
    return "#efc09c";
  };
  return (
    <svg width={Math.min(width, W - 28)} height={height} viewBox={`0 0 ${width} ${height}`}>
      {["Seg", "Qua", "Sex", "Dom"].map((d, i) => (
        <text key={d} x={0} y={top + i * 2 * (cell + gap) + cell - 3} fontSize="9" fill={C.muted}>
          {d}
        </text>
      ))}
      {data.heatMonths.map((m) => (
        <text
          key={`${m.col}-${m.label}`}
          x={left + m.col * (cell + gap)}
          y={10}
          fontSize="9"
          fill={C.muted}
        >
          {m.label}
        </text>
      ))}
      {data.heat.map((c) => (
        <rect
          key={c.iso}
          x={left + c.col * (cell + gap)}
          y={top + c.row * (cell + gap)}
          width={cell}
          height={cell}
          rx={3}
          fill={shade(c.minutes)}
        />
      ))}
    </svg>
  );
}

function Delta({ value }: { value: number }) {
  if (value === 0) return <span className="text-[color:var(--rp-muted)]">estável</span>;
  return (
    <span className={value > 0 ? "text-[#4f6a49]" : "text-[#b8402f]"}>
      {value > 0 ? "+" : ""}
      {value}%
    </span>
  );
}

function Sheet({
  athlete,
  periodo,
  refOffset,
  dia,
}: {
  athlete?: string;
  periodo?: Period;
  refOffset?: number;
  dia?: string;
}) {
  const allWorkouts = useWorkoutStore((s) => s.workouts);
  // Com um atleta escolhido, o relatorio so leva os treinos dele e, nos
  // treinos em dupla, so as linhas de core dele (ou sem dono definido).
  const workouts = useMemo(() => {
    const byPeriod = periodo ? filterByPeriod(allWorkouts, periodo, refOffset ?? 0, dia) : allWorkouts;
    if (!athlete) return byPeriod;
    return forAthlete(byPeriod, athlete);
  }, [allWorkouts, athlete, periodo, refOffset, dia]);
  const periodLabel = !periodo
    ? ""
    : periodo === "dia" && dia
      ? format(parseDate(dia), "dd/MM/yyyy")
      : isPickablePeriod(periodo) && refOffset
        ? periodOffsetLabel(periodo, refOffset)
        : (PERIODS.find((p) => p.value === periodo)?.label ?? "");
  // Com periodo filtrado, "hoje" passa a ser o ultimo treino do recorte: a
  // sequencia e a frequencia refletem o periodo, nao os dias sem treino depois dele.
  const data = useMemo(() => {
    const lastDate = periodo ? workouts.reduce((m, w) => (w.date > m ? w.date : m), "") : "";
    return buildReport(workouts, lastDate ? parseDate(lastDate) : new Date());
  }, [workouts, periodo]);
  const { stats } = data;
  // Mesma definicao de frequencia do Painel (ate hoje), para os dois baterem.
  const perWeek = useMemo(() => computeStats(workouts).sessionsPerWeek, [workouts]);
  const list = useMemo(() => sortedWorkouts(workouts), [workouts]);
  const muscleRegions = useMemo(() => regionRatios(workouts), [workouts]);
  // Um boneco por atividade (Pernas, Braços, Yoga, Bike…): no papel não há botões.
  const activityFigures = useMemo(() => {
    const list = activitiesIn(workouts);
    if (list.length < 2) return [];
    return list
      .map((a) => ({
        ...a,
        regions: regionRatios(workouts, a.key),
      }))
      .filter((a) => a.regions.length > 0);
  }, [workouts]);
  const muscleLevels = useMemo(
    () => Object.fromEntries(muscleRegions.map((r) => [r.id, r.ratio])),
    [muscleRegions],
  );
  const refDate = useMemo(() => referenceDate(workouts), [workouts]);
  const weeklyHeat = useMemo(() => regionWeekly(workouts, refDate), [workouts, refDate]);
  const coreWeek = useMemo(() => coreWeekly(workouts), [workouts]);
  const coreEx = useMemo(() => coreByExercise(workouts), [workouts]);
  const machineCharts = useMemo(
    () => machinesWithLoads(workouts).slice(0, 6).map((m) => ({ name: m.name, data: machineSeries(workouts, m.name, 8) })),
    [workouts],
  );
  const rest = useMemo(() => restStats(workouts), [workouts]);
  const athleteCompare = useMemo(
    () => athleteMonthly(workouts, "sessoes", refDate),
    [workouts, refDate],
  );
  const compareByMetric = useMemo(
    () => COMPARE_METRICS.map((m) => ({ ...m, data: athleteMonthly(workouts, m.value, refDate) })),
    [workouts, refDate],
  );
  const loadData = useMemo(() => loadProgress(workouts), [workouts]);
  const monthCompare = useMemo(() => monthVsPrevious(workouts, refDate), [workouts, refDate]);
  const generated = format(new Date(), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR });
  const periodText =
    data.first && data.last
      ? `${format(parseDate(data.first), "dd/MM/yyyy")} a ${format(parseDate(data.last), "dd/MM/yyyy")}`
      : "sem treinos";

  const intensityData = (["forte", "medio", "leve"] as const).map((k) => ({
    name: INTENSITY_LABEL[k],
    value: stats.byIntensity[k],
    color: k === "forte" ? C.accent : k === "medio" ? C.gold : C.green,
  }));
  const focusData = [
    { name: "Pernas", count: stats.byFocus.pernas.count, minutes: stats.byFocus.pernas.minutes },
    { name: "Braços", count: stats.byFocus.bracos.count, minutes: stats.byFocus.bracos.minutes },
  ];
  const share = (n: number) => (stats.all.count ? Math.round((n / stats.all.count) * 100) : 0);
  const weekDelta = deltaPct(stats.week.minutes, stats.lastWeek.minutes);
  const monthDelta = deltaPct(stats.month.count, stats.lastMonth.count);

  return (
    <div
      data-report
      className="report-sheet relative mx-auto bg-[color:var(--rp-paper)] text-[color:var(--rp-ink)] shadow-[0_10px_40px_rgba(0,0,0,0.35)]"
      style={
        {
          width: SHEET,
          padding: PAD,
          "--rp-ink": C.ink,
          "--rp-muted": C.muted,
          "--rp-faint": C.faint,
          "--rp-line": C.line,
          "--rp-accent": C.accent,
          "--rp-paper": "#fbf8f3",
        } as React.CSSProperties
      }
    >
      {/* Cabecalho */}
      <header className="flex items-center gap-5 border-b-2 border-[color:var(--rp-accent)] pb-4">
        <img src="/artha-logo.png" alt="ARTHA" className="h-[74px] w-auto" />
        <div className="min-w-0 flex-1">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.22em] text-[color:var(--rp-accent)]">
            {athlete ? `Relatório individual · ${athlete}` : "Relatório do diário de treino"}
          </p>
          <h1 className="font-display text-[30px] font-medium leading-tight tracking-tight">
            Forja de Treinos
          </h1>
          <p className="text-[12px] text-[color:var(--rp-muted)]">
            {periodLabel ? `${periodLabel} · ` : ""}
            {periodText} · {stats.all.count} {stats.all.count === 1 ? "treino" : "treinos"} ·{" "}
            {athlete ??
              stats.athletes
                .filter((a) => a.sessions > 0)
                .map((a) => a.name)
                .join(" e ")}
          </p>
        </div>
        <p className="self-start text-right text-[10px] leading-snug text-[color:var(--rp-faint)]">
          Gerado em
          <br />
          {generated}
        </p>
      </header>

      {/* 1. Indicadores */}
      <SectionTitle n="1">Indicadores gerais</SectionTitle>
      <div className="grid grid-cols-4 gap-2.5">
        <Kpi
          label="Treinos"
          value={String(stats.all.count)}
          hint={athlete ? `de ${athlete}` : periodo ? "no período" : "no diário todo"}
        />
        <Kpi
          label="Horas"
          value={formatHours(stats.all.minutes)}
          hint={formatDuration(stats.all.minutes)}
        />
        <Kpi label="Média" value={formatDuration(stats.avgDuration)} hint="por sessão" />
        <Kpi
          label="Frequência"
          value={perWeek.toFixed(1).replace(".", ",")}
          hint="treinos / semana"
        />
        <Kpi
          label="Constância"
          value={`${data.consistency}%`}
          hint={`${data.activeWeeks} semanas ativas`}
        />
        <Kpi
          label={periodo ? "Sequência final" : "Sequência atual"}
          value={`${stats.streak}`}
          hint={periodo ? "dias seguidos até o último treino" : "dias seguidos"}
        />
        <Kpi label="Maior sequência" value={`${data.longestStreak}`} hint="dias seguidos" />
        <Kpi label="Semanas fortes" value={`${data.strongWeeks}`} hint="3 ou mais treinos" />
        <Kpi label="Aparelhos" value={`${data.totalMachines}`} hint="no total" />
        <Kpi label="Core" value={`${stats.all.coreReps}`} hint="repetições" />
        <Kpi
          label="Cardio"
          value={formatDuration(stats.all.cardio)}
          hint={stats.cardioKinds.length ? stats.cardioKinds.join(", ") : "no total"}
        />
        <Kpi
          label="Sessão mais longa"
          value={formatDuration(data.longest?.durationMin ?? 0)}
          hint={`menor: ${formatDuration(data.minDuration)}`}
        />
      </div>

      {!periodo && (
        <Card title="Esta semana" subtitle="Semana atual contra a anterior" className="mt-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="font-display text-[22px] leading-none tabular-nums">{stats.week.count}</p>
              <p className="mt-1 text-[10.5px] text-[color:var(--rp-muted)]">sessões</p>
            </div>
            <div>
              <p className="font-display text-[22px] leading-none tabular-nums">
                {formatDuration(stats.week.minutes)}
              </p>
              <p className="mt-1 text-[10.5px] text-[color:var(--rp-muted)]">em treino</p>
            </div>
          </div>
          <p className="mt-2 text-[11px] text-[color:var(--rp-muted)]">
            Volume semanal <Delta value={weekDelta} /> em relação à semana passada
            {stats.lastWeek.count
              ? ` (${stats.lastWeek.count} treinos, ${formatDuration(stats.lastWeek.minutes)})`
              : " (sem treinos na semana anterior)"}
            .
          </p>
        </Card>
      )}

      <Card title="Leitura rápida" subtitle="Resumo automático dos seus números" className="mt-3">
        <ul className="space-y-1.5 text-[12px] leading-snug">
          {data.insights.map((t) => (
            <li key={t} className="flex gap-2">
              <span className="mt-[5px] size-1.5 shrink-0 rounded-full bg-[color:var(--rp-accent)]" />
              <span>{t}</span>
            </li>
          ))}
        </ul>
      </Card>


      <SectionTitle n="2">Músculos e evolução corporal</SectionTitle>
      <div className="space-y-3">
      {muscleRegions.length > 0 && (
        <Card
          title="Músculos trabalhados"
          subtitle="Do verde claro (pouco) ao vermelho escuro (mais trabalhado), no período do relatório"
        >
          <div className="mx-auto max-w-[400px]">
            <MuscleFigure levels={muscleLevels} print />
          </div>
          <div className="mx-auto mt-3 max-w-[400px]">
            <div
              className="h-2 rounded-full"
              style={{
                background: `linear-gradient(90deg, ${IDLE_COLOR}, ${levelColor(0).fill} 20%, ${levelColor(0.5).fill}, ${levelColor(1).fill})`,
              }}
            />
            <div className="mt-1 flex justify-between text-[10px] text-[color:var(--rp-muted)]">
              <span>não trabalhado</span>
              <span>mais trabalhado</span>
            </div>
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
            {muscleRegions.map((r) => (
              <li key={r.id} className="flex items-center gap-1.5">
                <span
                  className="size-2.5 rounded-full"
                  style={{ background: levelColor(r.ratio).fill }}
                />
                {r.label}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {activityFigures.length > 0 && (
        <Card
          title="Músculos por atividade"
          subtitle="Cada atividade do período e os músculos que ela trabalhou (cor mais escura = mais trabalhado)"
        >
          <div className="grid grid-cols-2 gap-3">
            {activityFigures.map((a) => (
              <div key={a.key} className="report-avoid">
                <p className="text-center text-[11px] font-semibold text-[color:var(--rp-ink)]">{a.label}</p>
                <div className="mx-auto max-w-[190px]">
                  <MuscleFigure
                    levels={Object.fromEntries(a.regions.map((r) => [r.id, r.ratio]))}
                    print
                  />
                </div>
                <p className="mt-1 text-center text-[9.5px] text-[color:var(--rp-muted)]">
                  {a.regions
                    .slice(0, 4)
                    .map((r) => r.label)
                    .join(", ")}
                </p>
              </div>
            ))}
          </div>
        </Card>
      )}

      {weeklyHeat.rows.length > 0 && (
        <Card
          title="Mapa de calor semanal"
          subtitle="Quanto cada músculo foi trabalhado em cada uma das últimas 8 semanas (cor mais escura = mais trabalhado)"
        >
          <table className="w-full border-separate text-[10.5px]" style={{ borderSpacing: "3px" }}>
            <thead>
              <tr className="text-[9.5px] text-[color:var(--rp-muted)]">
                <th className="w-[112px]" />
                {weeklyHeat.weeks.map((week) => (
                  <th key={week.start} className="font-normal">
                    {week.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {weeklyHeat.rows.map((row) => (
                <tr key={row.id}>
                  <td className="whitespace-nowrap pr-2 text-left text-[color:var(--rp-muted)]">{row.label}</td>
                  {row.cells.map((value, i) => (
                    <td
                      key={weeklyHeat.weeks[i].start}
                      className="h-[15px] rounded-[3px]"
                      style={{ background: value > 0 ? heatColor(value) : "#ece6da" }}
                    />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2 flex items-center gap-2 text-[10px] text-[color:var(--rp-muted)]">
            <span>menos</span>
            <span
              className="h-2 flex-1 rounded-full"
              style={{ background: HEAT_GRADIENT }}
            />
            <span>mais</span>
          </div>
        </Card>
      )}

      <BodyReportCard athlete={athlete} />

        <Card
          title="Grupo muscular"
          subtitle="Sessões por grupo (inclui o que foi marcado em Outros treinos)"
        >
          <BarChart
            width={W - 28}
            height={Math.max(130, stats.byMuscleGroup.length * 38 + 10)}
            data={stats.byMuscleGroup}
            layout="vertical"
            margin={{ top: 2, right: 36, left: 0, bottom: 0 }}
          >
            <XAxis type="number" hide />
            <YAxis
              type="category"
              dataKey="name"
              tick={<WrapTick fontSize={15} fill={C.ink} maxChars={16} />}
              axisLine={false}
              tickLine={false}
              width={130}
              interval={0}
            />
            <Bar
              dataKey="sessions"
              fill={C.gold}
              radius={[0, 4, 4, 0]}
              barSize={18}
              isAnimationActive={false}
            >
              <LabelList dataKey="sessions" position="right" fontSize={13} fill={C.ink} />
            </Bar>
          </BarChart>
        </Card>
        {stats.byMuscleGroup.length > 0 && (
          <Card
            title="Ranking de grupos musculares"
            subtitle="Contagem de aparições nos registros do período"
          >
            <ol className="grid grid-cols-2 gap-2.5">
              {stats.byMuscleGroup.slice(0, 8).map((row, i) => {
                const days = [...new Set(row.dates.filter(Boolean))];
                const shown = days.slice(0, 10).map((iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`);
                return (
                  <li
                    key={row.name}
                    className="report-avoid rounded-lg bg-[#fdeee6] px-2.5 py-2"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-display text-[15px] leading-none tabular-nums text-[color:var(--rp-accent)]">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11px] font-medium leading-tight">{row.name}</p>
                        <p className="text-[9px] leading-tight text-[color:var(--rp-muted)]">
                          {row.sessions} {row.sessions === 1 ? "registro" : "registros"}
                        </p>
                      </div>
                      <span className="font-display text-[16px] leading-none tabular-nums">
                        {row.sessions}
                      </span>
                    </div>
                    <p className="mt-1 text-[8.5px] leading-snug text-[color:var(--rp-muted)]">
                      Dias: {shown.join(" · ")}
                      {days.length > shown.length ? ` · +${days.length - shown.length}` : ""}
                    </p>
                  </li>
                );
              })}
            </ol>
            {coreEx.length > 0 && (
              <p className="mt-2.5 text-[10px] leading-snug text-[color:var(--rp-muted)]">
                Core por exercício:{" "}
                {coreEx.map((e) => `${e.exercise} ${e.reps.toLocaleString("pt-BR")}`).join(" · ")}
              </p>
            )}
          </Card>
        )}
      </div>

      <SectionTitle n="3">Evolução no tempo</SectionTitle>
      <div className="space-y-3">
        <Card title="Volume semanal" subtitle="Minutos treinados por semana (últimas 20)">
          <BarChart
            width={W - 28}
            height={170}
            data={data.weeksShown}
            margin={{ top: 16, right: 4, left: 4, bottom: 0 }}
          >
            <CartesianGrid vertical={false} stroke={C.grid} />
            <XAxis dataKey="label" tick={TICK} axisLine={false} tickLine={false} interval={0} />
            <YAxis hide />
            <Bar dataKey="minutes" fill={C.ink} radius={[3, 3, 0, 0]} isAnimationActive={false}>
              <LabelList
                dataKey="minutes"
                position="top"
                fontSize={8.5}
                fill={C.muted}
                formatter={(v: number) => (v ? v : "")}
              />
            </Bar>
          </BarChart>
        </Card>

        <div className="grid grid-cols-2 gap-3.5">
          <Card title="Evolução mensal" subtitle="Minutos por mês">
            <BarChart
              width={HALF - 28}
              height={160}
              data={data.months}
              margin={{ top: 16, right: 4, left: 4, bottom: 0 }}
            >
              <CartesianGrid vertical={false} stroke={C.grid} />
              <XAxis dataKey="label" tick={TICK} axisLine={false} tickLine={false} />
              <YAxis hide />
              <Bar
                dataKey="minutes"
                fill={C.accent}
                radius={[3, 3, 0, 0]}
                isAnimationActive={false}
              >
                <LabelList dataKey="minutes" position="top" fontSize={9} fill={C.muted} />
              </Bar>
            </BarChart>
          </Card>
          <Card title="Treinos por mês" subtitle="Quantidade de sessões">
            <BarChart
              width={HALF - 28}
              height={160}
              data={data.months}
              margin={{ top: 16, right: 4, left: 4, bottom: 0 }}
            >
              <CartesianGrid vertical={false} stroke={C.grid} />
              <XAxis dataKey="label" tick={TICK} axisLine={false} tickLine={false} />
              <YAxis hide />
              <Bar dataKey="count" fill={C.gold} radius={[3, 3, 0, 0]} isAnimationActive={false}>
                <LabelList dataKey="count" position="top" fontSize={9} fill={C.muted} />
              </Bar>
            </BarChart>
          </Card>
        </div>

        <Card
          title="Ritmo do mês"
          subtitle={`${monthCompare.currentLabel} contra ${monthCompare.previousLabel}`}
        >
          <div className="grid grid-cols-4 gap-2.5">
            {monthCompare.rows.map((row) => (
              <div key={row.key} className="report-avoid rounded-md border border-[color:var(--rp-line)] px-2.5 py-2">
                <p className="text-[9.5px] font-semibold uppercase tracking-wider text-[color:var(--rp-muted)]">
                  {row.label}
                </p>
                <p className="mt-1 font-display text-[20px] leading-none tabular-nums">
                  {row.current}
                  {row.unit && <span className="ml-1 text-[10px] text-[color:var(--rp-muted)]">{row.unit}</span>}
                </p>
                <p className="mt-1 text-[10px] text-[color:var(--rp-muted)]">
                  antes: {row.previous}
                  {row.unit ? ` ${row.unit}` : ""} · <Delta value={deltaPct(row.current, row.previous)} />
                </p>
              </div>
            ))}
          </div>
          <p className="mb-1 mt-3 text-[10.5px] text-[color:var(--rp-muted)]">
            Minutos acumulados dia a dia
          </p>
          <InlineLegend
            items={[
              { color: ATHLETE_COLORS[0], label: monthCompare.currentLabel },
              { color: ATHLETE_COLORS[1], label: monthCompare.previousLabel },
            ]}
          />
          <LineChart
            width={W - 28}
            height={150}
            data={monthCompare.cumulative}
            margin={{ top: 8, right: 8, left: 8, bottom: 0 }}
          >
            <CartesianGrid vertical={false} stroke={C.grid} />
            <XAxis dataKey="day" tick={TICK} axisLine={false} tickLine={false} interval={2} />
            <YAxis hide />
            <Line
              type="monotone"
              dataKey="previous"
              stroke={ATHLETE_COLORS[1]}
              strokeWidth={2}
              strokeDasharray="4 3"
              dot={false}
              isAnimationActive={false}
            />
            <Line
              type="monotone"
              dataKey="current"
              stroke={ATHLETE_COLORS[0]}
              strokeWidth={2.5}
              dot={false}
              isAnimationActive={false}
            />
          </LineChart>
        </Card>

        {!athlete && athleteCompare.athletes.length > 1 && (
          <Card title="Atletas lado a lado" subtitle="Evolução mês a mês, últimos 6 meses">
            <InlineLegend
              items={athleteCompare.athletes.map((name, i) => ({
                color: ATHLETE_COLORS[i % ATHLETE_COLORS.length],
                label: name,
              }))}
            />
            <div className="mt-1 grid grid-cols-3 gap-2.5">
              {compareByMetric.map((m) => (
                <div key={m.value}>
                  <p className="text-center text-[10.5px] font-semibold text-[color:var(--rp-ink)]">
                    {m.label}
                    <span className="font-normal text-[color:var(--rp-muted)]"> ({m.unit})</span>
                  </p>
                  <BarChart
                    width={(W - 28 - 20) / 3}
                    height={150}
                    data={m.data.rows}
                    barGap={1}
                    margin={{ top: 14, right: 2, left: 2, bottom: 0 }}
                  >
                    <CartesianGrid vertical={false} stroke={C.grid} />
                    <XAxis dataKey="label" tick={TICK} axisLine={false} tickLine={false} />
                    <YAxis hide />
                    {m.data.athletes.map((name, i) => (
                      <Bar
                        key={name}
                        dataKey={name}
                        fill={ATHLETE_COLORS[i % ATHLETE_COLORS.length]}
                        radius={[2, 2, 0, 0]}
                        isAnimationActive={false}
                      >
                        <LabelList dataKey={name} position="top" fontSize={7.5} fill={C.muted} />
                      </Bar>
                    ))}
                  </BarChart>
                </div>
              ))}
            </div>
          </Card>
        )}

        <Card title="Evolução de carga" subtitle="Quilos das notas e de Outros treinos, por atleta">
          {loadData.rows.length < 2 ? (
            <p className="text-[11px] leading-snug text-[color:var(--rp-muted)]">
              Sem cargas anotadas o bastante. Escreva nas notas do treino, por exemplo “Pesos: Vânia 5kg,
              Geovanil 12kg”, e a linha de evolução aparece aqui.
            </p>
          ) : (
            <>
              <InlineLegend
                items={loadData.athletes.map((name, i) => ({
                  color: ATHLETE_COLORS[i % ATHLETE_COLORS.length],
                  label: name,
                }))}
              />
              <LineChart
                width={W - 28}
                height={160}
                data={loadData.rows}
                margin={{ top: 12, right: 10, left: 8, bottom: 0 }}
              >
                <CartesianGrid vertical={false} stroke={C.grid} />
                <XAxis
                  dataKey="label"
                  tick={TICK}
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                  minTickGap={22}
                />
                <YAxis hide domain={[0, "dataMax + 2"]} />
                {loadData.athletes.map((name, i) => (
                  <Line
                    key={name}
                    type="monotone"
                    dataKey={name}
                    stroke={ATHLETE_COLORS[i % ATHLETE_COLORS.length]}
                    strokeWidth={2}
                    dot={{ r: 3, fill: ATHLETE_COLORS[i % ATHLETE_COLORS.length], stroke: "#fff", strokeWidth: 1 }}
                    connectNulls
                    isAnimationActive={false}
                  >
                    <LabelList dataKey={name} position="top" fontSize={8} fill={C.muted} />
                  </Line>
                ))}
              </LineChart>
            </>
          )}
        </Card>

        <Card title="Duração por sessão" subtitle="Minutos de cada treino, do primeiro ao último">
          <LineChart
            width={W - 28}
            height={160}
            data={data.durationSeries}
            margin={{ top: 8, right: 8, left: 8, bottom: 0 }}
          >
            <CartesianGrid vertical={false} stroke={C.grid} />
            <XAxis
              dataKey="label"
              tick={TICK}
              axisLine={false}
              tickLine={false}
              interval="preserveStartEnd"
              minTickGap={26}
            />
            <YAxis hide domain={["dataMin - 10", "dataMax + 10"]} />
            <Line
              type="monotone"
              dataKey="minutes"
              stroke={C.accent}
              strokeWidth={2}
              dot={{ r: 2.5, fill: C.accent, stroke: "#fff", strokeWidth: 1 }}
              isAnimationActive={false}
            />
          </LineChart>
        </Card>

        <Card title="Carga por aparelho" subtitle="kg usados em cada sessão, por atleta (os 6 aparelhos mais registrados)">
          {machineCharts.length === 0 ? (
            <p className="text-[11px] leading-snug text-[color:var(--rp-muted)]">
              Nenhum peso por aparelho registrado ainda. Ao salvar um treino com o peso de cada aparelho,
              a evolução aparece aqui.
            </p>
          ) : (
            <>
              <InlineLegend
                items={[...new Set(machineCharts.flatMap((m) => m.data.athletes))].map((name, i) => ({
                  color: ATHLETE_COLORS[i % ATHLETE_COLORS.length],
                  label: name,
                }))}
              />
              <div className="mt-1 grid grid-cols-2 gap-3">
                {machineCharts.map((m) => (
                  <div key={m.name} className="report-avoid">
                    <p className="text-center text-[10.5px] font-semibold">{m.name}</p>
                    <BarChart
                      width={HALF - 28}
                      height={130}
                      data={m.data.rows}
                      barGap={1}
                      margin={{ top: 14, right: 4, left: 4, bottom: 0 }}
                    >
                      <CartesianGrid vertical={false} stroke={C.grid} />
                      <XAxis dataKey="label" tick={TICK} axisLine={false} tickLine={false} />
                      <YAxis hide />
                      {m.data.athletes.map((name) => {
                        const idx = [...new Set(machineCharts.flatMap((x) => x.data.athletes))].indexOf(name);
                        return (
                          <Bar
                            key={name}
                            dataKey={name}
                            fill={ATHLETE_COLORS[(idx < 0 ? 0 : idx) % ATHLETE_COLORS.length]}
                            radius={[2, 2, 0, 0]}
                            isAnimationActive={false}
                          >
                            <LabelList
                              dataKey={name}
                              position="top"
                              fontSize={8}
                              fill={C.muted}
                              formatter={(v: number) => (v ? String(v).replace(".", ",") : "")}
                            />
                          </Bar>
                        );
                      })}
                    </BarChart>
                  </div>
                ))}
              </div>
            </>
          )}
        </Card>

        <Card title="Treino × descanso" subtitle="Tempo ativo e de descanso, do timer">
          {!rest ? (
            <p className="text-[11px] leading-snug text-[color:var(--rp-muted)]">
              Nenhuma sessão com o timer de treino e descanso ainda.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2.5">
                {[
                  { value: formatDuration(rest.activeMin), label: "tempo ativo" },
                  { value: formatDuration(rest.restMin), label: "de descanso" },
                  { value: `${rest.restPct}%`, label: "é descanso" },
                ].map((tile) => (
                  <div key={tile.label} className="report-avoid rounded-lg bg-[#fdeee6] px-2 py-2 text-center">
                    <p className="font-display text-[16px] leading-none tabular-nums">{tile.value}</p>
                    <p className="mt-1 text-[10px] text-[color:var(--rp-muted)]">{tile.label}</p>
                  </div>
                ))}
              </div>
              <p className="mb-1 mt-2 text-[10.5px] text-[color:var(--rp-muted)]">
                Descanso médio por sessão: {formatDuration(rest.avgRestMin)} · {rest.sessions}{" "}
                {rest.sessions === 1 ? "sessão" : "sessões"} com timer
              </p>
              <InlineLegend
                items={[
                  { color: ATHLETE_COLORS[0], label: "Ativo" },
                  { color: ATHLETE_COLORS[2], label: "Descanso" },
                ]}
              />
              <BarChart
                width={W - 28}
                height={130}
                data={rest.series}
                margin={{ top: 8, right: 8, left: 8, bottom: 0 }}
              >
                <CartesianGrid vertical={false} stroke={C.grid} />
                <XAxis dataKey="label" tick={TICK} axisLine={false} tickLine={false} />
                <YAxis hide />
                <Bar dataKey="ativo" stackId="t" fill={ATHLETE_COLORS[0]} isAnimationActive={false} />
                <Bar
                  dataKey="descanso"
                  stackId="t"
                  fill={ATHLETE_COLORS[2]}
                  radius={[2, 2, 0, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            </>
          )}
        </Card>

        <Card
          title="Core — repetições por semana"
          subtitle="Séries × repetições somadas em cada semana (últimas 20)"
        >
          <BarChart
            width={W - 28}
            height={150}
            data={data.weeksShown}
            margin={{ top: 16, right: 4, left: 4, bottom: 0 }}
          >
            <CartesianGrid vertical={false} stroke={C.grid} />
            <XAxis dataKey="label" tick={TICK} axisLine={false} tickLine={false} interval={0} />
            <YAxis hide />
            <Bar dataKey="coreReps" fill={C.green} radius={[3, 3, 0, 0]} isAnimationActive={false}>
              <LabelList
                dataKey="coreReps"
                position="top"
                fontSize={8.5}
                fill={C.muted}
                formatter={(v: number) => (v ? v : "")}
              />
            </Bar>
          </BarChart>
        </Card>

        {coreWeek && (
          <Card
            title="Core por semana — repetições"
            subtitle={`De ${coreWeek.first} na primeira semana a ${coreWeek.peak} no pico`}
          >
            <AreaChart
              width={W - 28}
              height={140}
              data={coreWeek.rows}
              margin={{ top: 8, right: 4, left: 4, bottom: 0 }}
            >
              <defs>
                <linearGradient id="rp-core-area" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={C.accent} stopOpacity={0.4} />
                  <stop offset="100%" stopColor={C.accent} stopOpacity={0.04} />
                </linearGradient>
              </defs>
              <XAxis dataKey="label" hide />
              <YAxis hide domain={[0, "dataMax"]} />
              <Area
                type="monotone"
                dataKey="reps"
                stroke={C.accent}
                strokeWidth={2.2}
                fill="url(#rp-core-area)"
                dot={false}
                isAnimationActive={false}
              />
            </AreaChart>
            <div className="mt-1 flex items-center justify-between text-[10.5px] text-[color:var(--rp-muted)]">
              <span>Semana 1 · {coreWeek.first}</span>
              <span className="font-semibold text-[color:var(--rp-accent)]">Pico · {coreWeek.peak}</span>
              <span>Última · {coreWeek.last}</span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2.5">
              {[
                { value: coreWeek.total, label: "reps totais" },
                { value: coreWeek.peak, label: "maior semana" },
                { value: coreWeek.onlyAbdominal, label: "só abdominal" },
              ].map((tile) => (
                <div
                  key={tile.label}
                  className="report-avoid rounded-lg bg-[#fdeee6] px-2 py-2 text-center"
                >
                  <p className="font-display text-[18px] leading-none tabular-nums">
                    {tile.value.toLocaleString("pt-BR")}
                  </p>
                  <p className="mt-1 text-[10px] text-[color:var(--rp-muted)]">{tile.label}</p>
                </div>
              ))}
            </div>
          </Card>
        )}

      </div>

      <SectionTitle n="4">Perfil do treino</SectionTitle>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3.5">
          <Card title="Intensidade" subtitle="Distribuição das sessões">
            <div className="flex items-center gap-3">
              <Pie3D data={intensityData} className="w-[150px] shrink-0" />
              <div className="flex-1">
                <Legend
                  items={intensityData.map((e) => ({
                    color: e.color,
                    label: e.name,
                    value: `${e.value} (${share(e.value)}%)`,
                  }))}
                />
              </div>
            </div>
          </Card>
          <Card title="Pernas vs braços" subtitle="Sessões e tempo por foco">
            <BarChart
              width={HALF - 28}
              height={124}
              data={focusData}
              layout="vertical"
              margin={{ top: 4, right: 64, left: 0, bottom: 0 }}
            >
              <XAxis type="number" hide />
              <YAxis
                type="category"
                dataKey="name"
                tick={{ ...TICK, fontSize: 15, fontWeight: 700, fill: C.ink }}
                axisLine={false}
                tickLine={false}
                width={70}
              />
              <Bar
                dataKey="minutes"
                fill={C.green}
                radius={[0, 4, 4, 0]}
                barSize={22}
                isAnimationActive={false}
              >
                {focusData.map((f) => (
                  <Cell key={f.name} fill={f.name === "Pernas" ? "#4f9a3f" : "#3b74d6"} />
                ))}
                <LabelList
                  dataKey="minutes"
                  position="right"
                  fontSize={12}
                  fill={C.muted}
                  formatter={(v: number) => formatDuration(v)}
                />
              </Bar>
            </BarChart>
            <p className="mt-1 text-[11px] text-[color:var(--rp-muted)]">
              {focusData[0].count} sessões de pernas · {focusData[1].count} de braços · média{" "}
              {data.avgByFocus.pernas} / {data.avgByFocus.bracos} min
            </p>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-3.5">
          <Card title="Dia da semana" subtitle="Em que dias você mais treina">
            <BarChart
              width={W - 28}
              height={160}
              data={data.weekday}
              margin={{ top: 16, right: 4, left: 4, bottom: 0 }}
            >
              <CartesianGrid vertical={false} stroke={C.grid} />
              <XAxis dataKey="label" tick={TICK} axisLine={false} tickLine={false} />
              <YAxis hide />
              <Bar dataKey="count" fill={C.ink} radius={[3, 3, 0, 0]} isAnimationActive={false}>
                <LabelList dataKey="count" position="top" fontSize={9} fill={C.muted} />
              </Bar>
            </BarChart>
          </Card>
        </div>

        <Card
          title="Calendário de treinos"
          subtitle="Cada quadrado é um dia — quanto mais escuro, mais minutos treinados (últimas 26 semanas)"
        >
          <Heatmap data={data} />
          <div className="mt-2 flex items-center gap-1.5 text-[10px] text-[color:var(--rp-muted)]">
            <span>menos</span>
            {["#ece6da", "#efc09c", "#d98a58", C.accent, "#8f3f14"].map((c) => (
              <span key={c} className="size-3 rounded-[3px]" style={{ background: c }} />
            ))}
            <span>mais</span>
          </div>
        </Card>
      </div>

      <SectionTitle n="5">Comparativos</SectionTitle>
      <div className="space-y-3">
        {!athlete && (
          <Card title="Comparação entre atletas" subtitle="Desempenho de cada um">
            <table className="w-full text-[11.5px]">
              <thead>
                <tr className="border-b border-[color:var(--rp-line)] text-left text-[10px] uppercase tracking-wider text-[color:var(--rp-muted)]">
                  <th className="py-1.5 font-semibold">Atleta</th>
                  <th className="py-1.5 text-right font-semibold">Sessões</th>
                  <th className="py-1.5 text-right font-semibold">Tempo</th>
                  <th className="py-1.5 text-right font-semibold">Média</th>
                  <th className="py-1.5 text-right font-semibold">Core (reps)</th>
                </tr>
              </thead>
              <tbody>
                {stats.athletes.map((a) => (
                  <tr key={a.name} className="border-b border-[color:var(--rp-line)] last:border-0">
                    <td className="py-1.5 font-medium">{a.name}</td>
                    <td className="py-1.5 text-right tabular-nums">{a.sessions}</td>
                    <td className="py-1.5 text-right tabular-nums">{formatDuration(a.minutes)}</td>
                    <td className="py-1.5 text-right tabular-nums">
                      {formatDuration(a.sessions ? Math.round(a.minutes / a.sessions) : 0)}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{a.coreReps}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}

        {!periodo && (
          <div className="grid grid-cols-3 gap-3.5">
            <Card title="Semana atual vs anterior">
              <p className="text-[12px]">
                Agora: <b>{stats.week.count}</b> {stats.week.count === 1 ? "treino" : "treinos"} ·{" "}
                {formatDuration(stats.week.minutes)}
              </p>
              <p className="text-[12px]">
                Anterior: <b>{stats.lastWeek.count}</b>{" "}
                {stats.lastWeek.count === 1 ? "treino" : "treinos"} ·{" "}
                {formatDuration(stats.lastWeek.minutes)}
              </p>
              <p className="mt-1 text-[12px]">
                Tempo: <Delta value={weekDelta} />
              </p>
            </Card>
            <Card title="Mês atual vs anterior">
              <p className="text-[12px]">
                Agora: <b>{stats.month.count}</b> {stats.month.count === 1 ? "treino" : "treinos"} ·{" "}
                {formatDuration(stats.month.minutes)}
              </p>
              <p className="text-[12px]">
                Anterior: <b>{stats.lastMonth.count}</b>{" "}
                {stats.lastMonth.count === 1 ? "treino" : "treinos"} ·{" "}
                {formatDuration(stats.lastMonth.minutes)}
              </p>
              <p className="mt-1 text-[12px]">
                Treinos: <Delta value={monthDelta} />
              </p>
            </Card>
            <Card title="Pernas vs braços">
              <p className="text-[12px]">
                Pernas: <b>{focusData[0].count}</b> · {formatDuration(focusData[0].minutes)}
              </p>
              <p className="text-[12px]">
                Braços: <b>{focusData[1].count}</b> · {formatDuration(focusData[1].minutes)}
              </p>
              <p className="mt-1 text-[12px]">
                <Delta value={deltaPct(focusData[0].minutes, focusData[1].minutes)} /> de pernas sobre braços
              </p>
            </Card>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3.5">
          <Card title="Cardio por tipo" subtitle="Minutos e sessões">
            {data.cardioByKind.length ? (
              <Legend
                items={data.cardioByKind.map((c) => ({
                  color: C.accent,
                  label: `${c.kind} · ${c.sessions}×`,
                  value: formatDuration(c.minutes),
                }))}
              />
            ) : (
              <p className="text-[11.5px] text-[color:var(--rp-muted)]">
                Nenhum cardio registrado.
              </p>
            )}
          </Card>
          <Card title="Core por exercício" subtitle="Repetições acumuladas">
            {data.coreByExercise.length ? (
              <Legend
                items={data.coreByExercise.slice(0, 8).map((c) => ({
                  color: C.green,
                  label: c.exercise,
                  value: `${c.reps}`,
                }))}
              />
            ) : (
              <p className="text-[11.5px] text-[color:var(--rp-muted)]">Nenhum core registrado.</p>
            )}
          </Card>
        </div>
      </div>

      <SectionTitle n="6">Registro completo dos treinos</SectionTitle>
      <table className="w-full border-collapse text-[10.5px] leading-snug">
        <thead>
          <tr className="border-b-2 border-[color:var(--rp-ink)] text-left text-[9.5px] uppercase tracking-wider text-[color:var(--rp-muted)]">
            <th className="w-[92px] py-1.5 pr-2 font-semibold">Data</th>
            <th className="w-[52px] py-1.5 pr-2 font-semibold">Foco</th>
            <th className="w-[62px] py-1.5 pr-2 font-semibold">Duração</th>
            <th className="w-[50px] py-1.5 pr-2 font-semibold">Int.</th>
            <th className="py-1.5 font-semibold">Detalhes</th>
          </tr>
        </thead>
        <tbody>
          {list.map((w) => {
            const blocks = workoutBlocks(w);
            return (
              <tr
                key={w.id}
                className="report-avoid border-b border-[color:var(--rp-line)] align-top"
              >
                <td className="py-1.5 pr-2">
                  <b className="tabular-nums">{format(parseDate(w.date), "dd/MM/yyyy")}</b>
                  <br />
                  <span className="text-[color:var(--rp-muted)]">{formatWeekday(w.date)}</span>
                </td>
                <td className="py-1.5 pr-2 font-medium">{displayFocusLabel(w.focusLabel)}</td>
                <td className="py-1.5 pr-2 tabular-nums">{formatDuration(w.durationMin)}</td>
                <td className="py-1.5 pr-2">{INTENSITY_LABEL[w.intensity]}</td>
                <td className="py-1.5 text-[color:var(--rp-ink)]">
                  <span className="text-[color:var(--rp-muted)]">{w.athletes.join(", ")}</span>
                  {w.muscleGroups.length > 0 && (
                    <span className="block">
                      <span className="text-[color:var(--rp-muted)]">Grupo: </span>
                      {w.muscleGroups.join(", ")}
                    </span>
                  )}
                  {blocks.map((block) => (
                    <span key={block.label} className="mt-0.5 block">
                      <span className="text-[color:var(--rp-muted)]">
                        {block.label}
                        {block.summary ? ` · ${block.summary}` : ""}
                        {block.items.length || block.note ? ":" : ""}
                      </span>
                      {block.note ? ` ${block.note}` : null}
                      {block.items.map((item) => (
                        <span key={item.title} className="block pl-2">
                          <span className="font-medium text-[color:var(--rp-muted)]">{item.title}</span>
                          {item.lines.map((line, i) => (
                            <span key={i} className="block pl-2">
                              {line.athlete ? <b className="font-medium">{line.athlete}: </b> : null}
                              {line.text}
                            </span>
                          ))}
                        </span>
                      ))}
                    </span>
                  ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <footer className="mt-6 flex items-center justify-between border-t border-[color:var(--rp-line)] pt-3 text-[10px] text-[color:var(--rp-faint)]">
        <span>ARTHA · Forja de Treinos</span>
        <span>
          {stats.all.count} treinos · gerado em {generated}
        </span>
      </footer>
    </div>
  );
}

function ReportPage() {
  const { atleta: athlete, periodo, ref, dia } = Route.useSearch();
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    setRoot(document.body);
    document.body.classList.add("report-open");
    const fit = () => setZoom(Math.min(1, (window.innerWidth - 16) / SHEET));
    fit();
    window.addEventListener("resize", fit);
    return () => {
      document.body.classList.remove("report-open");
      window.removeEventListener("resize", fit);
    };
  }, []);

  if (!root) return null;

  return createPortal(
    <div id="report-root" className="fixed inset-0 z-[80] overflow-auto bg-[#2b2622]">
      <div className="report-toolbar sticky top-0 z-10 flex items-center gap-3 bg-[#141210]/95 px-4 py-3 backdrop-blur-md">
        <Link
          to="/dashboard"
          className="flex h-11 items-center gap-2 rounded-md bg-[#1c1916] px-4 text-[15px] font-medium text-[#f4efe8]"
        >
          <ArrowLeft className="size-5" />
          Voltar
        </Link>
        <button
          type="button"
          onClick={() => window.print()}
          className="flex h-11 flex-1 items-center justify-center gap-2 rounded-md bg-[#f4efe8] px-4 text-[15px] font-semibold text-[#0c0b0a]"
        >
          <Printer className="size-5" />
          Imprimir / Salvar PDF
        </button>
      </div>
      <p className="report-toolbar px-4 pt-3 text-center text-[13px] text-[#9a9086]">
        Página A4 em retrato. Na janela de impressão, escolha “Salvar como PDF”.
      </p>
      <div className="py-4" style={{ zoom }}>
        <Sheet athlete={athlete} periodo={periodo} refOffset={ref} dia={dia} />
      </div>
    </div>,
    root,
  );
}
