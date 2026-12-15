import { useState, type ComponentProps, type ReactNode } from "react";
import { format, subDays } from "date-fns";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  LabelList,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BodyEvolutionSection } from "@/components/body-evolution";
import {
  ATHLETE_LINE,
  ATHLETE_TONES,
  CHART_COLORS,
  useStickyTooltip,
  WrapTick,
  type Tone,
} from "@/components/chart-kit";
import { Pie3D } from "@/components/pie3d";
import { MuscleFigure } from "@/components/muscle-figure";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  HEAT_GRADIENT,
  activitiesIn,
  IDLE_COLOR,
  heatColor,
  levelColor,
  regionRatios,
  regionWeekly,
} from "@/lib/muscle-map";
import { computeStats, deltaPct } from "@/lib/stats";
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
  type CompareMetric,
} from "@/lib/compare";
import { useAccent, type Accent } from "@/lib/accent";
import { formatDuration, formatHours, formatWeekday } from "@/lib/format";
import { useTheme } from "@/lib/theme";
import type { Workout } from "@/lib/types";
import { INTENSITY_LABEL } from "@/lib/types";

export function DashboardPanel({
  workouts,
  extraAthletes = [],
  periodActive = false,
  singleAthlete = false,
  periodLabel = "",
}: {
  workouts: Workout[];
  extraAthletes?: string[];
  /** A period filter is applied — hide the fixed "atual vs anterior" blocks. */
  periodActive?: boolean;
  /** A single athlete is selected — hide the per-athlete grid (redundant). */
  singleAthlete?: boolean;
  /** "nesta semana" / "neste mês" / … — captions Core and Cardio to the filter. */
  periodLabel?: string;
}) {
  const theme = useTheme();
  const [muscleView, setMuscleView] = useState<"periodo" | "semana" | "ultimo">("periodo");
  // Botão de atividade (Pernas, Braços, Bike, Yoga…): mostra só os músculos dela. null = tudo.
  const [muscleActivity, setMuscleActivity] = useState<string | null>(null);
  const [compareMetric, setCompareMetric] = useState<CompareMetric>("sessoes");
  const [openRank, setOpenRank] = useState<string | null>(null);
  const [pickedMachine, setPickedMachine] = useState<string | null>(null);
  const accent = useAccent();
  const c = { ...CHART_COLORS[theme], accent: theme === "dark" ? accent.dark : accent.light };
  // `contentStyle` alone does not color the label / item text (Recharts sets
  // those per-entry), so on a dark background the numbers rendered near-black
  // and unreadable — force them here, per theme.
  const tooltipProps = {
    contentStyle: {
      background: c.tooltipBg,
      border: `1px solid ${c.tooltipBorder}`,
      borderRadius: 12,
      boxShadow: "0 10px 30px rgba(0,0,0,0.35)",
      padding: "8px 12px",
    },
    itemStyle: { color: c.tooltipItem, fontSize: 12, padding: 0 },
    labelStyle: { color: c.tooltipLabel, fontSize: 11, marginBottom: 4 },
    wrapperStyle: { outline: "none", zIndex: 20 },
  } as const;

  const stats = computeStats(workouts, new Date(), extraAthletes);
  const weekDelta = deltaPct(stats.week.minutes, stats.lastWeek.minutes);
  const monthDelta = deltaPct(stats.month.count, stats.lastMonth.count);

  const intensityData = (["forte", "medio", "leve"] as const).map((key) => ({
    name: INTENSITY_LABEL[key],
    value: stats.byIntensity[key],
    color: key === "forte" ? c.accent : key === "medio" ? c.warn : c.ok,
  }));

  // "Período" soma tudo o que está filtrado; com muito histórico um treino novo
  // quase não mexe nele, então há também 7 dias e só o último treino.
  const lastWorkoutDate = workouts.reduce((max, w) => (w.date > max ? w.date : max), "");
  const sevenDaysAgo = format(subDays(new Date(), 6), "yyyy-MM-dd");
  const muscleWorkouts =
    muscleView === "ultimo"
      ? workouts.filter((w) => w.date === lastWorkoutDate)
      : muscleView === "semana"
        ? workouts.filter((w) => w.date >= sevenDaysAgo)
        : workouts;
  const activities = activitiesIn(workouts);
  const activeActivity = activities.some((a) => a.key === muscleActivity) ? muscleActivity : null;
  const muscleRegions = regionRatios(muscleWorkouts, activeActivity ?? undefined);
  const muscleLevels = Object.fromEntries(muscleRegions.map((r) => [r.id, r.ratio]));
  const anyMuscleWorked = regionRatios(workouts).length > 0;
  const activityLabel = activities.find((a) => a.key === activeActivity)?.label;
  const muscleCaption =
    (activityLabel ? `${activityLabel} · ` : "") +
    (muscleView === "ultimo"
      ? `Treino de ${lastWorkoutDate.slice(8, 10)}/${lastWorkoutDate.slice(5, 7)}`
      : `${muscleWorkouts.length} ${muscleWorkouts.length === 1 ? "treino" : "treinos"}${
          muscleView === "semana"
            ? " nos últimos 7 dias"
            : periodActive
              ? ` ${periodLabel}`
              : " no diário"
        }`);

  const focusData = [
    { name: "Pernas", minutes: stats.byFocus.pernas.minutes, count: stats.byFocus.pernas.count },
    { name: "Braços", minutes: stats.byFocus.bracos.minutes, count: stats.byFocus.bracos.count },
  ];

  // One independent 4s "stay visible after tap" timer per chart.
  const volumeTip = useStickyTooltip();
  const monthsTip = useStickyTooltip();
  const durationTip = useStickyTooltip();
  const coreEvolutionTip = useStickyTooltip();
  const muscleGroupTip = useStickyTooltip();
  const athleteTip = useStickyTooltip();
  const loadTip = useStickyTooltip();
  const monthCompareTip = useStickyTooltip();
  const coreWeekTip = useStickyTooltip();
  const machineTip = useStickyTooltip();
  const restTip = useStickyTooltip();

  // Comparacoes de evolucao (mesma regra do PDF).
  const refDate = referenceDate(workouts);
  const athleteCompare = athleteMonthly(workouts, compareMetric, refDate);
  const loadData = loadProgress(workouts);
  const monthCompare = monthVsPrevious(workouts, refDate);
  const weeklyHeat = regionWeekly(workouts, refDate);
  const coreWeek = coreWeekly(workouts);
  const machineList = machinesWithLoads(workouts);
  const activeMachine =
    machineList.find((m) => m.name.toLowerCase() === (pickedMachine ?? "").toLowerCase())?.name ??
    machineList[0]?.name ??
    "";
  const machineData = activeMachine ? machineSeries(workouts, activeMachine, 6) : null;
  const rest = restStats(workouts);
  const coreEx = coreByExercise(workouts);
  const lineColors = ATHLETE_LINE[theme];
  const metricUnit = COMPARE_METRICS.find((m) => m.value === compareMetric)?.unit ?? "";

  return (
    <div className="space-y-5">
      <section className="grid grid-cols-2 gap-3.5">
        <Kpi label="Treinos" value={String(stats.all.count)} hint="total no diário" />
        <Kpi
          label="Horas"
          value={formatHours(stats.all.minutes)}
          hint={formatDuration(stats.all.minutes)}
        />
        <Kpi label="Média" value={formatDuration(stats.avgDuration)} hint="por sessão" />
        <Kpi
          label="Frequência"
          value={stats.sessionsPerWeek.toFixed(1).replace(".", ",")}
          hint="treinos / semana"
        />
      </section>

      {!periodActive && (
        <Card className="p-4">
          <p className="text-[18px] font-bold uppercase tracking-widest text-muted-foreground">
            Esta semana
          </p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <p className="font-display text-3xl tabular-nums leading-none">{stats.week.count}</p>
              <p className="mt-1 text-[21px] text-muted-foreground">sessões</p>
            </div>
            <div>
              <p className="font-display text-3xl tabular-nums leading-none">
                {formatDuration(stats.week.minutes)}
              </p>
              <p className="mt-1 text-[21px] text-muted-foreground">em treino</p>
            </div>
          </div>
          <p className="mt-3 text-[21px] text-muted-foreground">
            Volume semanal <Delta value={weekDelta} /> em relação à semana passada
            {stats.lastWeek.count
              ? ` (${stats.lastWeek.count} treinos, ${formatDuration(stats.lastWeek.minutes)})`
              : " (sem treinos na semana anterior)"}
            .
          </p>
        </Card>
      )}

      {anyMuscleWorked && (
        <ChartBlock title="Músculos trabalhados" subtitle="grupos, foco, core, cardio e notas">
          <div className="seg-track mb-3 grid grid-cols-3 gap-1">
            {(
              [
                { value: "periodo", label: "Período" },
                { value: "semana", label: "7 dias" },
                { value: "ultimo", label: "Último" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setMuscleView(opt.value)}
                data-on={muscleView === opt.value}
                className="seg-item min-h-11 text-[21px] font-medium"
              >
                {opt.label}
              </button>
            ))}
          </div>
          {activities.length > 1 && (
            <div className="mb-3 flex flex-wrap gap-2">
              {[{ key: null, label: "Tudo" }, ...activities].map((a) => (
                <button
                  key={a.key ?? "tudo"}
                  type="button"
                  onClick={() => setMuscleActivity(a.key)}
                  data-on={a.key === activeActivity}
                  aria-pressed={a.key === activeActivity}
                  className="pill-3d min-h-11 px-4 text-[21px] font-medium"
                >
                  {a.label}
                </button>
              ))}
            </div>
          )}
          <p className="mb-3 text-[21px] text-faint">{muscleCaption}</p>
          {muscleRegions.length === 0 ? (
            <p className="py-6 text-center text-[21px] text-muted-foreground">
              Nenhum treino com músculos registrados nesse recorte.
            </p>
          ) : (
            <>
              <MuscleFigure levels={muscleLevels} />
              <div className="mt-4">
                <div
                  className="h-2.5 rounded-full"
                  style={{
                    background: `linear-gradient(90deg, ${IDLE_COLOR}, ${levelColor(0).fill} 20%, ${levelColor(0.5).fill}, ${levelColor(1).fill})`,
                  }}
                />
                <div className="mt-1 flex justify-between text-[18px] text-faint">
                  <span>não trabalhado</span>
                  <span>mais trabalhado</span>
                </div>
              </div>
              <ul className="mt-3 flex flex-wrap gap-2 text-[21px]">
                {muscleRegions.map((r) => (
                  <li
                    key={r.id}
                    className="chip-3d gap-2 !text-[21px] text-foreground"
                  >
                    <span
                      className="size-3 rounded-full"
                      style={{ background: levelColor(r.ratio).fill }}
                    />
                    {r.label}
                  </li>
                ))}
              </ul>
            </>
          )}
        </ChartBlock>
      )}

      {weeklyHeat.rows.length > 0 && (
        <ChartBlock
          title="Mapa de calor semanal"
          subtitle="esforço de cada músculo por semana"
        >
          <div className="space-y-1.5">
            <div className="flex items-end gap-2">
              <span className="w-[6.25rem] shrink-0" />
              <div className="grid flex-1 grid-cols-8 gap-1.5 text-[16px] text-faint">
                {weeklyHeat.weeks.map((week, i) => (
                  <span key={week.start} className="col-span-2 truncate first:col-start-1 even:hidden">
                    {i % 2 === 0 ? week.label : ""}
                  </span>
                ))}
              </div>
            </div>
            {weeklyHeat.rows.map((row) => (
              <div key={row.id} className="flex items-center gap-2">
                <span className="w-[6.25rem] shrink-0 truncate text-[19px] text-muted-foreground">
                  {row.id === "posteriores" ? "Posteriores" : row.label}
                </span>
                <div className="grid flex-1 grid-cols-8 gap-1.5">
                  {row.cells.map((value, i) => (
                    <span
                      key={weeklyHeat.weeks[i].start}
                      title={`${row.label} · semana de ${weeklyHeat.weeks[i].label}`}
                      className="h-6 rounded-md shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_2px_0_rgba(0,0,0,0.35)]"
                      style={{ background: value > 0 ? heatColor(value) : "var(--color-muted)" }}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-2 text-[18px] text-faint">
            <span>menos</span>
            <span
              className="h-2.5 flex-1 rounded-full"
              style={{ background: HEAT_GRADIENT }}
            />
            <span>mais</span>
          </div>
          <p className="mt-1 text-[18px] text-faint">
            A última coluna é a semana de {weeklyHeat.weeks[weeklyHeat.weeks.length - 1].label}.
          </p>
        </ChartBlock>
      )}

      <BodyEvolutionSection athlete={singleAthlete ? workouts[0]?.athletes[0] : undefined} />

      {stats.byMuscleGroup.length === 0 ? null : (
        <ChartBlock
          title="Grupo muscular"
          subtitle={`sessões por grupo${periodActive ? ` ${periodLabel}` : ""}`}
        >
          <ResponsiveContainer
            width="100%"
            height={Math.max(200, stats.byMuscleGroup.length * 60 + 30)}
          >
            <BarChart
              data={stats.byMuscleGroup}
              layout="vertical"
              barSize={30}
              margin={{ top: 6, right: 34, left: 0, bottom: 0 }}
              onClick={(state) => {
                if (state?.activePayload) {
                  muscleGroupTip.show({
                    label: state.activeLabel,
                    payload: state.activePayload,
                    coordinate: state.activeCoordinate,
                  });
                }
              }}
            >
              <CartesianGrid horizontal={false} stroke={c.grid} />
              <XAxis
                type="number"
                tick={{ fill: c.muted, fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                allowDecimals={false}
              />
              <YAxis
                type="category"
                dataKey="name"
                tick={<WrapTick fontSize={17} fill={c.tooltipItem} maxChars={13} />}
                axisLine={false}
                tickLine={false}
                width={112}
                interval={0}
              />
              <Tooltip
                {...tooltipProps}
                active={muscleGroupTip.sticky ? true : false}
                payload={
                  muscleGroupTip.sticky ? (muscleGroupTip.sticky.payload as never) : undefined
                }
                label={muscleGroupTip.sticky ? muscleGroupTip.sticky.label : undefined}
                coordinate={muscleGroupTip.sticky ? muscleGroupTip.sticky.coordinate : undefined}
                formatter={(value) => [
                  `${Number(value)} ${Number(value) === 1 ? "sessão" : "sessões"}`,
                  "Grupo",
                ]}
              />
              <Bar dataKey="sessions" fill={c.accent} shape={<Bar3DH />}>
                <LabelList
                  dataKey="sessions"
                  position="right"
                  fontSize={17}
                  fontWeight={600}
                  fill={c.tooltipItem}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartBlock>
      )}

      {stats.byMuscleGroup.length > 0 && (
        <ChartBlock
          title="Ranking de grupos musculares"
          subtitle="toque num grupo para ver os dias"
        >
          <ol className="space-y-2.5">
            {stats.byMuscleGroup.slice(0, 8).map((row, i) => {
              const isOpen = openRank === row.name;
              const days = [...new Set(row.dates.filter(Boolean))];
              return (
                <li key={row.name}>
                  <button
                    type="button"
                    onClick={() => setOpenRank(isOpen ? null : row.name)}
                    aria-expanded={isOpen}
                    className="stat-tile flex w-full items-center gap-3 px-3.5 py-3 text-left"
                  >
                    <span className="w-9 shrink-0 font-display text-[28px] leading-none tabular-nums text-accent">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[24px] leading-tight text-foreground">{row.name}</p>
                      <p className="text-[18px] leading-tight text-faint">
                        {row.sessions} {row.sessions === 1 ? "registro" : "registros"}
                      </p>
                    </div>
                    <span className="halo-text font-display text-[32px] leading-none tabular-nums text-foreground">
                      {row.sessions}
                    </span>
                    <ChevronDown
                      className={cn("size-6 shrink-0 text-faint transition-transform", isOpen && "rotate-180")}
                    />
                  </button>
                  {isOpen && (
                    <div className="mx-1 mt-2 rounded-2xl bg-muted/60 p-3.5">
                      <p className="text-[19px] text-muted-foreground">
                        {days.length} {days.length === 1 ? "dia registrado" : "dias registrados"} em{" "}
                        <span className="text-foreground">{row.name}</span>
                      </p>
                      <ul className="mt-2.5 flex flex-wrap gap-2">
                        {days.map((iso) => (
                          <li key={iso} className="chip-3d !text-[19px]">
                            <span className="tabular-nums text-foreground">
                              {iso.slice(8, 10)}/{iso.slice(5, 7)}
                            </span>
                            <span className="ml-1.5 text-faint">{formatWeekday(iso).slice(0, 3)}</span>
                          </li>
                        ))}
                      </ul>
                      {row.details.length > 0 && (
                        <p className="mt-2.5 text-[18px] leading-snug text-faint">
                          Inclui: {row.details.join(", ")}
                        </p>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          {coreEx.length > 0 && (
            <p className="mt-3 text-[19px] leading-snug text-faint">
              Core por exercício:{" "}
              {coreEx.map((e) => `${e.exercise} ${e.reps.toLocaleString("pt-BR")}`).join(" · ")}
            </p>
          )}
        </ChartBlock>
      )}

      <ChartBlock title="Volume semanal" subtitle="minutos nas últimas 8 semanas">
        <ResponsiveContainer width="100%" height={200}>
          <BarChart
            data={stats.weeks}
            barSize={18}
            onClick={(state) => {
              if (state?.activePayload) {
                volumeTip.show({
                  label: state.activeLabel,
                  payload: state.activePayload,
                  coordinate: state.activeCoordinate,
                });
              }
            }}
          >
            <CartesianGrid vertical={false} stroke={c.grid} />
            <XAxis
              dataKey="label"
              tick={{ fill: c.muted, fontSize: 11 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tick={{ fill: c.muted, fontSize: 10 }}
              axisLine={false}
              tickLine={false}
              width={30}
              allowDecimals={false}
            />
            <Tooltip
              {...tooltipProps}
              active={volumeTip.sticky ? true : false}
              payload={volumeTip.sticky ? (volumeTip.sticky.payload as never) : undefined}
              label={volumeTip.sticky ? volumeTip.sticky.label : undefined}
              coordinate={volumeTip.sticky ? volumeTip.sticky.coordinate : undefined}
              formatter={(value) => [`${Number(value)} min`, "Volume"]}
            />
            <Bar dataKey="minutes" fill={c.accent} shape={<Bar3D />} />
          </BarChart>
        </ResponsiveContainer>
      </ChartBlock>

      <ChartBlock title="Evolução mensal" subtitle="minutos por mês, últimos 6 meses">
        <ResponsiveContainer width="100%" height={200}>
          <ComposedChart
            data={stats.months}
            barSize={22}
            onClick={(state) => {
              if (state?.activePayload) {
                monthsTip.show({
                  label: state.activeLabel,
                  payload: state.activePayload,
                  coordinate: state.activeCoordinate,
                });
              }
            }}
          >
            <CartesianGrid vertical={false} stroke={c.grid} />
            <XAxis
              dataKey="label"
              tick={{ fill: c.muted, fontSize: 11 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tick={{ fill: c.muted, fontSize: 10 }}
              axisLine={false}
              tickLine={false}
              width={30}
              allowDecimals={false}
            />
            <Tooltip
              {...tooltipProps}
              active={monthsTip.sticky ? true : false}
              payload={monthsTip.sticky ? (monthsTip.sticky.payload as never) : undefined}
              label={monthsTip.sticky ? monthsTip.sticky.label : undefined}
              coordinate={monthsTip.sticky ? monthsTip.sticky.coordinate : undefined}
              formatter={(value) => [`${Number(value)} min`, "Volume"]}
            />
            <Bar dataKey="minutes" fill={c.accent} shape={<Bar3D />} />
            <Line
              type="monotone"
              dataKey="minutes"
              stroke={c.ok}
              strokeWidth={2.5}
              dot={{ r: 4, fill: c.ok, stroke: c.ink, strokeWidth: 1.5 }}
              activeDot={false}
              isAnimationActive={false}
              tooltipType="none"
              legendType="none"
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartBlock>

      <ChartBlock
        title="Ritmo do mês"
        subtitle={`${monthCompare.currentLabel} contra ${monthCompare.previousLabel}`}
      >
        <ul className="space-y-3">
          {monthCompare.rows.map((row) => {
            const delta = deltaPct(row.current, row.previous);
            return (
              <li key={row.key} className="flex items-end justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[21px] text-faint">{row.label}</p>
                  <p className="halo-text font-display text-[34px] leading-none tabular-nums text-foreground">
                    {row.current}
                    {row.unit && <span className="ml-1.5 text-[20px] text-muted-foreground">{row.unit}</span>}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-[21px] tabular-nums text-muted-foreground">
                    antes: {row.previous}
                    {row.unit ? ` ${row.unit}` : ""}
                  </p>
                  <p className="text-[24px] font-medium">
                    <Delta value={delta} />
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
        <p className="mb-1 mt-5 text-[21px] text-faint">Minutos acumulados dia a dia</p>
        <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[21px]">
          <span className="flex items-center gap-2">
            <span className="size-3 rounded-full" style={{ background: lineColors[0] }} />
            {monthCompare.currentLabel}
          </span>
          <span className="flex items-center gap-2 text-muted-foreground">
            <span className="size-3 rounded-full" style={{ background: lineColors[1] }} />
            {monthCompare.previousLabel}
          </span>
        </div>
        <ResponsiveContainer width="100%" height={200}>
          <LineChart
            data={monthCompare.cumulative}
            onClick={(state) => {
              if (state?.activePayload) {
                monthCompareTip.show({
                  label: `dia ${state.activeLabel}`,
                  payload: state.activePayload,
                  coordinate: state.activeCoordinate,
                });
              }
            }}
          >
            <CartesianGrid vertical={false} stroke={c.grid} />
            <XAxis
              dataKey="day"
              tick={{ fill: c.muted, fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              interval={4}
            />
            <YAxis
              tick={{ fill: c.muted, fontSize: 10 }}
              axisLine={false}
              tickLine={false}
              width={34}
              allowDecimals={false}
            />
            <Tooltip
              {...tooltipProps}
              active={monthCompareTip.sticky ? true : false}
              payload={monthCompareTip.sticky ? (monthCompareTip.sticky.payload as never) : undefined}
              label={monthCompareTip.sticky ? monthCompareTip.sticky.label : undefined}
              coordinate={monthCompareTip.sticky ? monthCompareTip.sticky.coordinate : undefined}
              formatter={(value, name) => [
                `${Number(value)} min`,
                name === "current" ? monthCompare.currentLabel : monthCompare.previousLabel,
              ]}
            />
            <Line
              type="monotone"
              dataKey="previous"
              stroke={lineColors[1]}
              strokeWidth={2.5}
              strokeDasharray="5 4"
              dot={false}
              activeDot={false}
              isAnimationActive={false}
            />
            <Line
              type="monotone"
              dataKey="current"
              stroke={lineColors[0]}
              strokeWidth={3.5}
              dot={false}
              activeDot={false}
              isAnimationActive={false}
              connectNulls={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </ChartBlock>

      {!singleAthlete && athleteCompare.athletes.length > 1 && (
        <ChartBlock title="Atletas lado a lado" subtitle="evolução mês a mês, últimos 6 meses">
          <div className="seg-track mb-3 grid grid-cols-3 gap-1">
            {COMPARE_METRICS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setCompareMetric(opt.value)}
                data-on={compareMetric === opt.value}
                className="seg-item min-h-11 text-[21px] font-medium"
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[21px]">
            {athleteCompare.athletes.map((name, i) => (
              <span key={name} className="flex items-center gap-2">
                <span
                  className="size-3 rounded-full"
                  style={{ background: lineColors[i % lineColors.length] }}
                />
                {name}
              </span>
            ))}
          </div>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart
              data={athleteCompare.rows}
              barGap={3}
              onClick={(state) => {
                if (state?.activePayload) {
                  athleteTip.show({
                    label: state.activeLabel,
                    payload: state.activePayload,
                    coordinate: state.activeCoordinate,
                  });
                }
              }}
            >
              <CartesianGrid vertical={false} stroke={c.grid} />
              <XAxis
                dataKey="label"
                tick={{ fill: c.muted, fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: c.muted, fontSize: 10 }}
                axisLine={false}
                tickLine={false}
                width={34}
                allowDecimals={false}
              />
              <Tooltip
                {...tooltipProps}
                active={athleteTip.sticky ? true : false}
                payload={athleteTip.sticky ? (athleteTip.sticky.payload as never) : undefined}
                label={athleteTip.sticky ? athleteTip.sticky.label : undefined}
                coordinate={athleteTip.sticky ? athleteTip.sticky.coordinate : undefined}
                formatter={(value) => [`${Number(value)} ${metricUnit}`, ""]}
              />
              {athleteCompare.athletes.map((name, i) => (
                <Bar
                  key={name}
                  dataKey={name}
                  fill={lineColors[i % lineColors.length]}
                  shape={<Bar3D tone={ATHLETE_TONES[i % ATHLETE_TONES.length]} />}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </ChartBlock>
      )}

      <ChartBlock title="Evolução de carga" subtitle="kg das notas e de Outros treinos, por atleta">
        {loadData.rows.length < 2 ? (
          <p className="py-4 text-[21px] leading-snug text-muted-foreground">
            Anote a carga nas notas do treino, por exemplo{" "}
            <span className="text-foreground">Pesos: Vânia 5kg, Geovanil 12kg</span>. Com dois treinos
            anotados, a linha de evolução aparece aqui.
          </p>
        ) : (
          <>
            <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[21px]">
              {loadData.athletes.map((name, i) => (
                <span key={name} className="flex items-center gap-2">
                  <span
                    className="size-3 rounded-full"
                    style={{ background: lineColors[i % lineColors.length] }}
                  />
                  {name}
                </span>
              ))}
            </div>
            <ResponsiveContainer width="100%" height={220}>
              <LineChart
                data={loadData.rows}
                onClick={(state) => {
                  if (state?.activePayload) {
                    loadTip.show({
                      label: state.activeLabel,
                      payload: state.activePayload,
                      coordinate: state.activeCoordinate,
                    });
                  }
                }}
              >
                <CartesianGrid vertical={false} stroke={c.grid} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: c.muted, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                  minTickGap={24}
                />
                <YAxis
                  tick={{ fill: c.muted, fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  width={34}
                  allowDecimals={false}
                  unit="kg"
                  domain={[0, "dataMax + 2"]}
                />
                <Tooltip
                  {...tooltipProps}
                  active={loadTip.sticky ? true : false}
                  payload={loadTip.sticky ? (loadTip.sticky.payload as never) : undefined}
                  label={loadTip.sticky ? loadTip.sticky.label : undefined}
                  coordinate={loadTip.sticky ? loadTip.sticky.coordinate : undefined}
                  formatter={(value) => [`${Number(value)} kg`, ""]}
                />
                {loadData.athletes.map((name, i) => (
                  <Line
                    key={name}
                    type="monotone"
                    dataKey={name}
                    stroke={lineColors[i % lineColors.length]}
                    strokeWidth={3.5}
                    dot={{ r: loadData.rows.length > 14 ? 3 : 5, fill: lineColors[i % lineColors.length], stroke: c.ink, strokeWidth: 1.5 }}
                    activeDot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </>
        )}
      </ChartBlock>

      <ChartBlock title="Duração por sessão" subtitle="últimos treinos">
        <ResponsiveContainer width="100%" height={200}>
          <LineChart
            data={stats.recent}
            onClick={(state) => {
              if (state?.activePayload) {
                durationTip.show({
                  label: state.activeLabel,
                  payload: state.activePayload,
                  coordinate: state.activeCoordinate,
                });
              }
            }}
          >
            <CartesianGrid vertical={false} stroke={c.grid} />
            <XAxis
              dataKey="date"
              tick={{ fill: c.muted, fontSize: 11 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tick={{ fill: c.muted, fontSize: 10 }}
              axisLine={false}
              tickLine={false}
              width={30}
              allowDecimals={false}
            />
            <Tooltip
              {...tooltipProps}
              active={durationTip.sticky ? true : false}
              payload={durationTip.sticky ? (durationTip.sticky.payload as never) : undefined}
              label={durationTip.sticky ? durationTip.sticky.label : undefined}
              coordinate={durationTip.sticky ? durationTip.sticky.coordinate : undefined}
              formatter={(value) => [`${Number(value)} min`, "Duração"]}
            />
            <Line
              type="monotone"
              dataKey="minutes"
              stroke={c.accent}
              strokeWidth={2}
              dot={{ r: 3, fill: c.accent, stroke: c.ink, strokeWidth: 1 }}
              activeDot={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </ChartBlock>

      <ChartBlock title="Carga por aparelho" subtitle="kg usados em cada sessão, por atleta">
        {machineList.length === 0 || !machineData ? (
          <p className="py-4 text-[21px] leading-snug text-muted-foreground">
            Ao salvar um treino com o peso de cada aparelho (nos cartões de “Aparelhos e notas”), a
            evolução da carga de cada um aparece aqui.
          </p>
        ) : (
          <>
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {machineList.slice(0, 12).map((m) => (
                <button
                  key={m.name}
                  type="button"
                  onClick={() => setPickedMachine(m.name)}
                  data-on={m.name === activeMachine}
                  className="pill-3d min-h-11 shrink-0 px-4 text-[21px] font-medium"
                >
                  {m.name}
                </button>
              ))}
            </div>
            <div className="mb-2 mt-1 flex flex-wrap gap-x-5 gap-y-1">
              {machineData.latest.map((l, i) => (
                <span key={l.athlete} className="flex items-center gap-2 text-[21px]">
                  <span
                    className="size-3 rounded-full"
                    style={{ background: lineColors[i % lineColors.length] }}
                  />
                  {l.athlete}
                  <span className="tabular-nums text-foreground">{String(l.kg).replace(".", ",")} kg</span>
                  {l.delta !== null && l.delta !== 0 && (
                    <span className="tabular-nums text-muted-foreground">
                      {l.delta > 0 ? "▲" : "▼"} {String(Math.abs(l.delta)).replace(".", ",")}
                    </span>
                  )}
                </span>
              ))}
            </div>
            <ResponsiveContainer width="100%" height={230}>
              <BarChart
                data={machineData.rows}
                barGap={3}
                margin={{ top: 22, right: 6, left: 0, bottom: 0 }}
                onClick={(state) => {
                  if (state?.activePayload) {
                    machineTip.show({
                      label: state.activeLabel,
                      payload: state.activePayload,
                      coordinate: state.activeCoordinate,
                    });
                  }
                }}
              >
                <CartesianGrid vertical={false} stroke={c.grid} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: c.muted, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: c.muted, fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  width={36}
                  allowDecimals={false}
                />
                <Tooltip
                  {...tooltipProps}
                  active={machineTip.sticky ? true : false}
                  payload={machineTip.sticky ? (machineTip.sticky.payload as never) : undefined}
                  label={machineTip.sticky ? machineTip.sticky.label : undefined}
                  coordinate={machineTip.sticky ? machineTip.sticky.coordinate : undefined}
                  formatter={(value) => [`${String(Number(value)).replace(".", ",")} kg`, ""]}
                />
                {machineData.athletes.map((name, i) => (
                  <Bar
                    key={name}
                    dataKey={name}
                    fill={lineColors[i % lineColors.length]}
                    shape={<Bar3D tone={ATHLETE_TONES[i % ATHLETE_TONES.length]} />}
                  >
                    <LabelList
                      dataKey={name}
                      position="top"
                      fontSize={12}
                      fill={c.tooltipItem}
                      formatter={(v: number) => (v ? String(v).replace(".", ",") : "")}
                    />
                  </Bar>
                ))}
              </BarChart>
            </ResponsiveContainer>
          </>
        )}
      </ChartBlock>

      <ChartBlock title="Treino × descanso" subtitle="tempo ativo e de descanso, do timer">
        {!rest ? (
          <p className="py-4 text-[21px] leading-snug text-muted-foreground">
            Use o timer ao treinar (toque para alternar entre treino e descanso) e, ao salvar, o
            tempo de cada um aparece aqui.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2.5">
              {[
                { value: formatDuration(rest.activeMin), label: "tempo ativo" },
                { value: formatDuration(rest.restMin), label: "de descanso" },
                { value: `${rest.restPct}%`, label: "é descanso" },
              ].map((tile) => (
                <div key={tile.label} className="stat-tile px-1 py-3 text-center">
                  <p className="halo-text font-display text-[20px] leading-none tabular-nums text-foreground">
                    {tile.value}
                  </p>
                  <p className="mt-1.5 text-[17px] leading-tight text-faint">{tile.label}</p>
                </div>
              ))}
            </div>
            <p className="mb-2 mt-3 text-[20px] text-muted-foreground">
              Descanso médio por sessão:{" "}
              <span className="tabular-nums text-foreground">{formatDuration(rest.avgRestMin)}</span>{" "}
              · {rest.sessions} {rest.sessions === 1 ? "sessão" : "sessões"} com timer
            </p>
            <div className="mb-2 flex gap-x-5 text-[20px]">
              <span className="flex items-center gap-2">
                <span className="size-3 rounded-full" style={{ background: lineColors[0] }} />
                Ativo
              </span>
              <span className="flex items-center gap-2">
                <span className="size-3 rounded-full" style={{ background: lineColors[2] }} />
                Descanso
              </span>
            </div>
            <ResponsiveContainer width="100%" height={190}>
              <BarChart
                data={rest.series}
                onClick={(state) => {
                  if (state?.activePayload) {
                    restTip.show({
                      label: state.activeLabel,
                      payload: state.activePayload,
                      coordinate: state.activeCoordinate,
                    });
                  }
                }}
              >
                <CartesianGrid vertical={false} stroke={c.grid} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: c.muted, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: c.muted, fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  width={34}
                  allowDecimals={false}
                />
                <Tooltip
                  {...tooltipProps}
                  active={restTip.sticky ? true : false}
                  payload={restTip.sticky ? (restTip.sticky.payload as never) : undefined}
                  label={restTip.sticky ? restTip.sticky.label : undefined}
                  coordinate={restTip.sticky ? restTip.sticky.coordinate : undefined}
                  formatter={(value, name) => [`${Number(value)} min`, name === "ativo" ? "Ativo" : "Descanso"]}
                />
                <Bar dataKey="ativo" stackId="t" fill={lineColors[0]} barSize={22} />
                <Bar dataKey="descanso" stackId="t" fill={lineColors[2]} radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </>
        )}
      </ChartBlock>

      <ChartBlock title="Core — evolução" subtitle="repetições por semana, últimas 8 semanas">
        <ResponsiveContainer width="100%" height={200}>
          <BarChart
            data={stats.weeks}
            barSize={18}
            onClick={(state) => {
              if (state?.activePayload) {
                coreEvolutionTip.show({
                  label: state.activeLabel,
                  payload: state.activePayload,
                  coordinate: state.activeCoordinate,
                });
              }
            }}
          >
            <CartesianGrid vertical={false} stroke={c.grid} />
            <XAxis
              dataKey="label"
              tick={{ fill: c.muted, fontSize: 11 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tick={{ fill: c.muted, fontSize: 10 }}
              axisLine={false}
              tickLine={false}
              width={34}
              allowDecimals={false}
            />
            <Tooltip
              {...tooltipProps}
              active={coreEvolutionTip.sticky ? true : false}
              payload={
                coreEvolutionTip.sticky ? (coreEvolutionTip.sticky.payload as never) : undefined
              }
              label={coreEvolutionTip.sticky ? coreEvolutionTip.sticky.label : undefined}
              coordinate={coreEvolutionTip.sticky ? coreEvolutionTip.sticky.coordinate : undefined}
              formatter={(value) => [`${Number(value)} reps`, "Core"]}
            />
            <Bar dataKey="coreReps" fill={c.accent} shape={<Bar3D />} />
          </BarChart>
        </ResponsiveContainer>
      </ChartBlock>

      {coreWeek && (
        <ChartBlock
          title="Core por semana — repetições"
          subtitle={`de ${coreWeek.first} na primeira semana a ${coreWeek.peak} no pico`}
        >
          <ResponsiveContainer width="100%" height={170}>
            <AreaChart
              data={coreWeek.rows}
              margin={{ top: 8, right: 4, left: 4, bottom: 0 }}
              onClick={(state) => {
                if (state?.activePayload) {
                  coreWeekTip.show({
                    label: `semana de ${state.activeLabel}`,
                    payload: state.activePayload,
                    coordinate: state.activeCoordinate,
                  });
                }
              }}
            >
              <defs>
                <linearGradient id="core-area" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={c.accent} stopOpacity={0.55} />
                  <stop offset="100%" stopColor={c.accent} stopOpacity={0.04} />
                </linearGradient>
              </defs>
              <XAxis dataKey="label" hide />
              <YAxis hide domain={[0, "dataMax"]} />
              <Tooltip
                {...tooltipProps}
                active={coreWeekTip.sticky ? true : false}
                payload={coreWeekTip.sticky ? (coreWeekTip.sticky.payload as never) : undefined}
                label={coreWeekTip.sticky ? coreWeekTip.sticky.label : undefined}
                coordinate={coreWeekTip.sticky ? coreWeekTip.sticky.coordinate : undefined}
                formatter={(value) => [`${Number(value)} reps`, "Core"]}
              />
              <Area
                type="monotone"
                dataKey="reps"
                stroke={c.accent}
                strokeWidth={3.5}
                fill="url(#core-area)"
                dot={false}
                activeDot={false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
          <div className="mt-1 flex items-center justify-between gap-2 text-[19px] text-faint">
            <span>Semana 1 · {coreWeek.first}</span>
            <span className="font-semibold" style={{ color: c.accent }}>
              Pico · {coreWeek.peak}
            </span>
            <span>Última · {coreWeek.last}</span>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2.5">
            {[
              { value: coreWeek.total, label: "reps totais" },
              { value: coreWeek.peak, label: "maior semana" },
              { value: coreWeek.onlyAbdominal, label: "só abdominal" },
            ].map((tile) => (
              <div key={tile.label} className="stat-tile px-2 py-3 text-center">
                <p className="halo-text font-display text-[28px] leading-none tabular-nums text-foreground">
                  {tile.value.toLocaleString("pt-BR")}
                </p>
                <p className="mt-1.5 text-[17px] leading-tight text-faint">{tile.label}</p>
              </div>
            ))}
          </div>
        </ChartBlock>
      )}

      <ChartBlock title="Intensidade" subtitle="distribuição das sessões">
        <div className="flex flex-col items-center gap-3">
          <Pie3D data={intensityData} className="w-full max-w-[17rem]" />
          <ul className="w-full space-y-2 text-[22px]">
            {intensityData.map((row) => (
              <li key={row.name} className="flex items-center gap-2.5">
                <span className="size-3.5 rounded-full" style={{ background: row.color }} />
                <span className="text-muted-foreground">{row.name}</span>
                <span className="ml-auto tabular-nums text-foreground">
                  {row.value} {row.value === 1 ? "sessão" : "sessões"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </ChartBlock>

      <ChartBlock title="Pernas vs braços" subtitle="minutos acumulados">
        <FocusBars3D rows={focusData} dark={theme === "dark"} />
      </ChartBlock>

      {!periodActive && (
        <section>
          <h2 className="font-display text-[24px] tracking-tight">Comparativos</h2>
          <p className="mt-1 text-[21px] text-muted-foreground">
            Semana, mês e atletas lado a lado.
          </p>
          <div className="mt-3 space-y-2">
            <CompareRow
              title="Semana atual vs anterior"
              leftLabel="agora"
              rightLabel="passada"
              left={`${stats.week.count} treinos · ${formatDuration(stats.week.minutes)}`}
              right={`${stats.lastWeek.count} treinos · ${formatDuration(stats.lastWeek.minutes)}`}
              delta={weekDelta}
            />
            <CompareRow
              title="Mês atual vs anterior"
              leftLabel="agora"
              rightLabel="passado"
              left={`${stats.month.count} treinos · ${formatDuration(stats.month.minutes)}`}
              right={`${stats.lastMonth.count} treinos · ${formatDuration(stats.lastMonth.minutes)}`}
              delta={monthDelta}
            />
            <CompareRow
              title="Pernas vs braços"
              leftLabel="pernas"
              rightLabel="braços"
              left={`${stats.byFocus.pernas.count} · ${formatDuration(stats.byFocus.pernas.minutes)}`}
              right={`${stats.byFocus.bracos.count} · ${formatDuration(stats.byFocus.bracos.minutes)}`}
              delta={deltaPct(stats.byFocus.pernas.minutes, stats.byFocus.bracos.minutes)}
              deltaSuffix=" de pernas sobre braços"
            />
          </div>
        </section>
      )}

      {!singleAthlete && (
        <section>
          <h2 className="font-display text-xl tracking-tight">Atletas</h2>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {stats.athletes.map((athlete) => (
              <Card key={athlete.name} className="p-4">
                <p className="text-[18px] font-bold uppercase tracking-widest text-muted-foreground">
                  {athlete.name}
                </p>
                <p className="mt-2 font-display text-2xl tabular-nums leading-none">
                  {athlete.sessions}
                </p>
                <p className="mt-1 text-[21px] text-muted-foreground">sessões</p>
                <p className="mt-3 text-[21px] text-muted-foreground">
                  Core <span className="tabular-nums text-foreground">{athlete.coreReps}</span> reps
                </p>
                <p className="text-[21px] text-muted-foreground">
                  <span className="tabular-nums text-foreground">
                    {formatDuration(athlete.minutes)}
                  </span>{" "}
                  em treino
                </p>
              </Card>
            ))}
          </div>
        </section>
      )}

      <section className="grid grid-cols-2 gap-3.5">
        <Card className="p-4">
          <p className="text-[18px] font-bold uppercase tracking-widest text-muted-foreground">
            Core
          </p>
          <p className="mt-2 font-display text-3xl tabular-nums leading-none">
            {stats.all.coreReps}
          </p>
          <p className="mt-1 text-[21px] text-muted-foreground">
            {periodActive
              ? `reps ${periodLabel}`
              : `reps no total — ${stats.week.coreReps} nesta semana`}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-[18px] font-bold uppercase tracking-widest text-muted-foreground">
            Cardio
          </p>
          <p className="mt-2 font-display text-3xl tabular-nums leading-none">
            {formatDuration(stats.all.cardio)}
          </p>
          <p className="mt-1 text-[21px] text-muted-foreground">
            {stats.cardioKinds.length ? stats.cardioKinds.join(", ") : "nenhum cardio"}
            {periodActive
              ? `, ${periodLabel}`
              : ` — ${formatDuration(stats.week.cardio)} nesta semana`}
          </p>
        </Card>
      </section>
    </div>
  );
}

function Card({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("glass-card", className)} {...props} />;
}

/**
 * Coluna 3D para os graficos de barras verticais: face frontal em degrade
 * laranja, topo mais claro e lateral escura (profundidade fixa, em pixels).
 */
/** Coluna 3D deitada (grafico de barras horizontal): frente em degrade, topo claro e ponta escura. */
function Bar3DH(props: { x?: number; y?: number; width?: number; height?: number }) {
  const { x = 0, y = 0, width = 0, height = 0 } = props;
  const accent = useAccent();
  if (!(width > 0) || !(height > 0)) return null;
  const t = accentBarTone(accent);
  const d = Math.min(9, height * 0.32, width);
  const fh = height - d;
  const id = `bar3dh-${accent.id}`;
  return (
    <g>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={t.top} />
          <stop offset="55%" stopColor={t.mid} />
          <stop offset="100%" stopColor={t.bottom} />
        </linearGradient>
      </defs>
      <rect x={x} y={y + d} width={width - d} height={fh} fill={`url(#${id})`} />
      <polygon
        points={`${x},${y + d} ${x + d},${y} ${x + width},${y} ${x + width - d},${y + d}`}
        fill={t.face}
      />
      <polygon
        points={`${x + width - d},${y + d} ${x + width},${y} ${x + width},${y + fh} ${x + width - d},${y + height}`}
        fill={t.side}
      />
    </g>
  );
}

const BAR_TONES: Record<
  Tone,
  { top: string; mid: string; bottom: string; face: string; side: string }
> = {
  orange: { top: "#f0975f", mid: "#d36a2c", bottom: "#a9481a", face: "#f7c9a3", side: "#8a3a14" },
  teal: { top: "#7ccbdd", mid: "#3f9db3", bottom: "#26697a", face: "#c3ecf4", side: "#1b4c58" },
  gold: { top: "#f3d37a", mid: "#d9a63a", bottom: "#a87618", face: "#fbe9b6", side: "#6f4f0e" },
  green: { top: "#b3d99b", mid: "#6fa352", bottom: "#47753a", face: "#dcf0cf", side: "#2f5226" },
};

/** Mistura dois #rrggbb (t = 0 fica em `a`, t = 1 em `b`). */
function mixHex(a: string, b: string, t: number) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `#${pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

function accentBarTone(a: Accent) {
  return {
    top: a.l1,
    mid: a.l2,
    bottom: a.l3,
    face: mixHex(a.l1, "#ffffff", 0.55),
    side: mixHex(a.l3, "#000000", 0.28),
  };
}

function Bar3D(props: {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  tone?: Tone | "accent";
}) {
  const { x = 0, y = 0, width = 0, height = 0, tone = "accent" } = props;
  const accent = useAccent();
  if (!(width > 0) || !(height > 0)) return null;
  const t = tone === "accent" ? accentBarTone(accent) : BAR_TONES[tone];
  const d = Math.min(7, width * 0.28, height);
  const fw = width - d;
  const id = `bar3d-front-${tone === "accent" ? accent.id : tone}`;
  return (
    <g>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={t.top} />
          <stop offset="55%" stopColor={t.mid} />
          <stop offset="100%" stopColor={t.bottom} />
        </linearGradient>
      </defs>
      <rect x={x} y={y + d} width={fw} height={height - d} fill={`url(#${id})`} />
      <polygon
        points={`${x},${y + d} ${x + d},${y} ${x + width},${y} ${x + fw},${y + d}`}
        fill={t.face}
      />
      <polygon
        points={`${x + fw},${y + d} ${x + width},${y} ${x + width},${y + height - d} ${x + fw},${y + height}`}
        fill={t.side}
      />
    </g>
  );
}

/** Pernas em verde e braços em azul, com barras 3D (relevo, brilho no topo e sombra de espessura). */
const FOCUS_TONES = {
  Pernas: {
    top: "#9fe07f",
    mid: "#5fb34a",
    bottom: "#2f7d2a",
    edge: "#1c4a18",
    glow: "rgba(95, 179, 74, 0.45)",
    textDark: "#8fd873",
    textLight: "#2f7d2a",
  },
  Braços: {
    top: "#8db8ff",
    mid: "#4a86e8",
    bottom: "#2455b3",
    edge: "#13307a",
    glow: "rgba(74, 134, 232, 0.45)",
    textDark: "#7fb0ff",
    textLight: "#2455b3",
  },
} as const;

function FocusBars3D({
  rows,
  dark,
}: {
  rows: { name: string; minutes: number; count: number }[];
  dark: boolean;
}) {
  const max = Math.max(1, ...rows.map((r) => r.minutes));
  return (
    <div className="space-y-6 pb-2">
      {rows.map((row) => {
        const t = FOCUS_TONES[row.name as keyof typeof FOCUS_TONES] ?? FOCUS_TONES.Pernas;
        const pct = row.minutes > 0 ? Math.max(8, (row.minutes / max) * 100) : 0;
        return (
          <div key={row.name}>
            <div className="flex items-end justify-between gap-3">
              <span
                className="min-w-0 truncate font-display text-[27px] font-semibold leading-none"
                style={{ color: dark ? t.textDark : t.textLight }}
              >
                {row.name}
              </span>
              <span className="shrink-0 text-right text-[18px] leading-tight text-muted-foreground">
                <span className="block whitespace-nowrap text-[22px] font-medium tabular-nums text-foreground">
                  {formatDuration(row.minutes)}
                </span>
                {row.count} {row.count === 1 ? "sessão" : "sessões"}
              </span>
            </div>
            <div
              className="relative mt-2.5 h-12 rounded-2xl"
              style={{ background: "var(--track-bg)", boxShadow: "var(--track-shadow)" }}
            >
              <div
                className="absolute inset-y-1 left-1.5 rounded-xl transition-[width] duration-700 ease-out"
                style={{
                  width: `calc(${pct}% - 12px)`,
                  minWidth: row.minutes > 0 ? "2.75rem" : 0,
                  background: `linear-gradient(180deg, ${t.top} 0%, ${t.mid} 55%, ${t.bottom} 100%)`,
                  boxShadow: `0 5px 0 ${t.edge}, 0 12px 18px ${t.glow}, inset 0 2px 0 rgba(255,255,255,0.6), inset 0 -3px 6px rgba(0,0,0,0.25)`,
                }}
              >
                <span
                  aria-hidden
                  className="absolute inset-x-2 top-0.5 h-3 rounded-full"
                  style={{ background: "linear-gradient(180deg, rgba(255,255,255,0.6), rgba(255,255,255,0))" }}
                />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <Card className="p-3.5">
      <p className="text-[18px] font-bold uppercase tracking-widest text-muted-foreground">
        {label}
      </p>
      <p className="halo-text mt-2 font-display text-[28px] tabular-nums leading-none tracking-tight">
        {value}
      </p>
      <p className="mt-1.5 text-[21px] text-faint">{hint}</p>
    </Card>
  );
}

function ChartBlock({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <Card className="p-4">
      <p className="text-[24px] font-medium text-foreground">{title}</p>
      <p className="mb-3 text-[24px] font-normal text-faint">{subtitle}</p>
      <div className="min-w-0">{children}</div>
    </Card>
  );
}

function Delta({ value }: { value: number }) {
  if (value === 0) return <span className="tabular-nums text-muted-foreground">estável</span>;
  const up = value > 0;
  return (
    <span className={up ? "tabular-nums text-ok" : "tabular-nums text-danger"}>
      {up ? "+" : ""}
      {value}%
    </span>
  );
}

function CompareRow({
  title,
  leftLabel,
  rightLabel,
  left,
  right,
  delta,
  deltaSuffix = "",
}: {
  title: string;
  leftLabel: string;
  rightLabel: string;
  left: string;
  right: string;
  delta: number;
  deltaSuffix?: string;
}) {
  return (
    <Card className="p-4">
      <p className="text-[24px] font-medium">{title}</p>
      <div className="mt-3 grid grid-cols-2 gap-3 text-[24px]">
        <div>
          <p className="text-[18px] uppercase tracking-widest text-faint">{leftLabel}</p>
          <p className="mt-1 text-foreground">{left}</p>
        </div>
        <div>
          <p className="text-[18px] uppercase tracking-widest text-faint">{rightLabel}</p>
          <p className="mt-1 text-foreground">{right}</p>
        </div>
      </div>
      <p className="mt-3 text-[21px] text-muted-foreground">
        <Delta value={delta} />
        {deltaSuffix}
      </p>
    </Card>
  );
}
