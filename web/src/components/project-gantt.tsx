'use client';

import {
  calendarDaysBetween,
  ganttBar,
  ganttMonths,
  ganttSpan,
  ganttWeeks,
  ganttWindow,
  stepLabel,
  type GanttPart,
  type ProjectMilestone,
  type RouteView,
  type Timeline,
  type TimelineStep,
} from '@coal/shared';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Pill } from '@/components/status-badge';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

type Zoom = 'fit' | 'close';

/** The whole project fits the page, down to this width for a month; then the chart scrolls. */
const MONTH_MIN_PX = 62;
/** Close up, a day is this wide, so a week can be read. */
const DAY_PX = 14;

const share = (n: number) => `${n * 100}%`;

/** The fill of one stretch of a bar: solid for days that have passed, softer for days to come. */
const partFill = (p: GanttPart) =>
  p.late
    ? p.ahead
      ? 'bg-chart-late-expected'
      : 'bg-chart-late'
    : p.ahead
      ? 'bg-chart-expected'
      : 'bg-chart-on-time';

const MILESTONE_FILL = {
  reached: 'bg-good-foreground',
  late: 'bg-bad-foreground',
  at_risk: 'bg-warning-foreground',
  on_track: 'bg-foreground',
  no_date: 'bg-muted-foreground',
} as const satisfies Record<ProjectMilestone['status'], string>;

const monthName = (month: string, withYear: boolean, long: boolean) =>
  new Intl.DateTimeFormat('en-IN', {
    month: long ? 'long' : 'short',
    ...(withYear && { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`));

/** What the pointer is on, and where the box that describes it goes. */
type Tip = { x: number; top: number; bottom: number } & (
  { step: TimelineStep } | { milestone: ProjectMilestone }
);

/**
 * A project's Gantt chart (docs/dashboard.md#the-gantt-chart): a row for each step, by stage. The
 * pale slot is when the step was planned; the bar in it is the time the step took (solid) or is
 * expected to take (softer); whatever runs past the planned end is red. A line marks today, and the
 * milestones sit on a row of their own. It draws only dates the timeline already holds, and the
 * table under it says the same in words. Drawn by hand: the website has no chart library.
 */
export function ProjectGantt({
  projectId,
  route,
  timeline,
  milestones,
}: {
  projectId: string;
  route: RouteView;
  timeline: Timeline;
  milestones: ProjectMilestone[];
}) {
  const t = useTranslations('gantt');
  const tTimeline = useTranslations('timeline');
  const tStatus = useTranslations('stepStatus');
  const tMilestone = useTranslations('milestones.status');
  const [zoom, setZoom] = useState<Zoom>('fit');
  const [tip, setTip] = useState<Tip | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const labelCell = useRef<HTMLDivElement>(null);

  const today = timeline.today;
  const rows = useMemo(
    () => timeline.steps.map((step) => ({ step, bar: ganttBar(step, today) })),
    [timeline.steps, today],
  );
  const dated = useMemo(() => milestones.filter((m) => m.targetDate), [milestones]);
  const win = useMemo(
    () =>
      ganttWindow([
        ...rows.flatMap(({ bar }) => [
          bar.plan?.start,
          bar.plan?.end,
          bar.parts[0]?.start,
          bar.parts.at(-1)?.end,
        ]),
        ...dated.map((m) => m.targetDate),
        timeline.plannedLaunch,
        timeline.forecastLaunch,
      ]),
    [rows, dated, timeline.plannedLaunch, timeline.forecastLaunch],
  );
  // Today is marked only while it is among the project's dates: a project long over has no today.
  const todayAt =
    win && today >= win.start && today <= win.end
      ? (calendarDaysBetween(win.start, today) + 0.5) / win.days
      : null;

  // Start with today in view, a third of the way in, wherever the chart is wider than the page.
  useEffect(() => {
    const el = scroller.current;
    if (!el || todayAt === null) return;
    const label = labelCell.current?.offsetWidth ?? 0;
    const track = el.scrollWidth - label;
    el.scrollLeft = Math.max(0, track * todayAt - (el.clientWidth - label) / 3);
  }, [zoom, todayAt, win?.days]);

  // The box describes what is under the pointer: once the page moves, it no longer is.
  const shown = tip !== null;
  useEffect(() => {
    if (!shown) return;
    const hideTip = () => setTip(null);
    window.addEventListener('scroll', hideTip, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', hideTip, { capture: true });
  }, [shown]);

  if (!win) return null;

  const months = ganttMonths(win);
  const weeks = zoom === 'close' ? ganttWeeks(win) : [];
  const lateSteps = rows.filter(({ bar }) => bar.parts.some((p) => p.late)).length;
  const dates = (start: string, end: string) =>
    start === end ? formatDate(start) : `${formatDate(start)} – ${formatDate(end)}`;

  const point = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX, top: box.top, bottom: box.bottom };
  };
  const hide = () => setTip(null);

  /** What the box says about a step: its state, its planned dates, its own dates, and how late. */
  const stepTip = (step: TimelineStep) => {
    const { plan, parts } = ganttBar(step, today);
    const first = parts[0];
    const last = parts.at(-1);
    const finished = step.status === 'approved' || step.status === 'done';
    const started = finished || !first?.ahead;
    const late = finished
      ? step.daysOver > 0 && t('tip.finishedLate', { count: step.daysOver })
      : step.daysLate > 0
        ? t('tip.lateSoFar', { count: step.daysLate })
        : step.daysOver > 0 && t('tip.expectedLate', { count: step.daysOver });
    return (
      <>
        <p className="text-[13px] font-semibold">
          <span className="mr-1.5 font-mono text-xs font-normal text-background/70">
            {stepLabel(step.key)}
          </span>
          {step.name}
        </p>
        <p className="text-background/75">{tStatus(step.status)}</p>
        <p>{plan ? t('tip.planned', { dates: dates(plan.start, plan.end) }) : t('tip.noPlan')}</p>
        {first && last && (
          <p>
            {finished
              ? t('tip.took', { dates: dates(first.start, last.end) })
              : started
                ? t('tip.running', { start: formatDate(first.start), end: formatDate(last.end) })
                : t('tip.expected', { dates: dates(first.start, last.end) })}
          </p>
        )}
        {late && (
          <p className="flex items-center gap-1.5 font-semibold">
            <span className="size-2 shrink-0 rounded-[2px] bg-chart-late ring-1 ring-background/50" />
            {late}
          </p>
        )}
      </>
    );
  };

  const legend: {
    key: 'plan' | 'taken' | 'expected' | 'late' | 'today' | 'milestone';
    mark: ReactNode;
  }[] = [
    { key: 'plan', mark: <span className="h-3 w-5 rounded-[4px] bg-chart-plan" /> },
    { key: 'taken', mark: <span className="h-2 w-5 rounded-[3px] bg-chart-on-time" /> },
    { key: 'expected', mark: <span className="h-2 w-5 rounded-[3px] bg-chart-expected" /> },
    {
      key: 'late',
      mark: (
        <span className="flex h-2 w-5 gap-px overflow-hidden rounded-[3px]">
          <span className="flex-1 bg-chart-late" />
          <span className="flex-1 bg-chart-late-expected" />
        </span>
      ),
    },
    { key: 'today', mark: <span className="h-3.5 w-0.5 rounded-full bg-foreground" /> },
    ...(dated.length > 0
      ? [{ key: 'milestone' as const, mark: <span className="size-2 rotate-45 bg-foreground" /> }]
      : []),
  ];

  return (
    <section className="grid gap-3" aria-labelledby="gantt-heading">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 id="gantt-heading" className="section-title">
          {t('heading')}
        </h3>
        {lateSteps > 0 && <Pill tone="bad">{t('lateSteps', { count: lateSteps })}</Pill>}
        <div
          role="group"
          aria-label={t('zoom')}
          className="ml-auto inline-flex gap-1 rounded-xl bg-muted p-1"
        >
          {(['fit', 'close'] as const).map((z) => (
            <button
              key={z}
              type="button"
              aria-pressed={zoom === z}
              onClick={() => setZoom(z)}
              className={cn(
                'inline-flex h-8 cursor-pointer items-center rounded-[9px] px-3.5 text-[13px] font-semibold whitespace-nowrap text-muted-foreground transition-[background-color,box-shadow,color] duration-200 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30 active:scale-[0.98]',
                zoom === z && 'bg-card text-foreground shadow-pill',
              )}
            >
              {t(z)}
            </button>
          ))}
        </div>
      </div>

      <figure
        aria-label={t('label')}
        className="surface overflow-hidden [--gantt-label:9.5rem] sm:[--gantt-label:15.5rem]"
      >
        <ul
          aria-hidden
          className="flex flex-wrap gap-x-5 gap-y-1.5 px-5 pt-4 pb-3 text-xs text-muted-foreground"
        >
          {legend.map((item) => (
            <li key={item.key} className="flex items-center gap-2">
              {item.mark}
              {t(`legend.${item.key}`)}
            </li>
          ))}
        </ul>

        <div ref={scroller} className="overflow-x-auto pb-3">
          <div
            className="relative"
            style={
              zoom === 'fit'
                ? {
                    width: '100%',
                    minWidth: `calc(var(--gantt-label) + ${months.length * MONTH_MIN_PX}px)`,
                  }
                : { width: `calc(var(--gantt-label) + ${win.days * DAY_PX}px)` }
            }
          >
            {/* The lines behind every row: where each month begins, and each week close up. */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0 right-0 left-(--gantt-label)"
            >
              {weeks.map((day) => (
                <span
                  key={day}
                  className="absolute top-7 bottom-0 w-px bg-border/60"
                  style={{ left: share(ganttSpan(win, day).left) }}
                />
              ))}
              {months.slice(1).map((m) => (
                <span
                  key={m.month}
                  className="absolute inset-y-0 w-px bg-border"
                  style={{ left: share(ganttSpan(win, m.start).left) }}
                />
              ))}
            </div>

            {/* The months, and under them the weeks (close up) and today's mark. */}
            <div className="flex h-12 border-b border-border">
              <div
                ref={labelCell}
                className="sticky left-0 z-30 flex w-(--gantt-label) shrink-0 border-r border-border items-end bg-card px-5 pb-1.5"
              >
                <span className="group-label">{t('stepColumn')}</span>
              </div>
              <div aria-hidden className="relative flex-1 text-xs text-muted-foreground">
                {months.map((m, i) => (
                  // The month's name stays in view while any of the month is: it follows the scroll.
                  <span
                    key={m.month}
                    className="absolute top-1.5 flex"
                    style={{
                      left: share(ganttSpan(win, m.start).left),
                      width: share(m.days / win.days),
                    }}
                  >
                    <span
                      className={cn(
                        'sticky left-(--gantt-label) pl-2 font-medium whitespace-nowrap',
                        zoom === 'fit' && 'text-[11px]',
                      )}
                    >
                      {monthName(m.month, i === 0 || m.month.endsWith('-01'), zoom === 'close')}
                    </span>
                  </span>
                ))}
                {weeks.map((day) => (
                  <span
                    key={day}
                    className="absolute bottom-1 pl-1.5 text-[11px] tabular-nums"
                    style={{ left: share(ganttSpan(win, day).left) }}
                  >
                    {Number(day.slice(8))}
                  </span>
                ))}
                {todayAt !== null && (
                  <span
                    className="absolute bottom-1 z-10 -translate-x-1/2 rounded-full bg-foreground px-1.5 py-px text-[10px] leading-4 font-semibold text-background"
                    style={{ left: share(todayAt) }}
                  >
                    {t('today')}
                  </span>
                )}
              </div>
            </div>

            {dated.length > 0 && (
              <div className="flex h-9 border-b border-border">
                <div className="sticky left-0 z-30 flex w-(--gantt-label) shrink-0 border-r border-border items-center bg-card px-5">
                  <span className="group-label">{t('milestones')}</span>
                </div>
                <div className="relative flex-1">
                  {dated.map((m) => (
                    <span
                      key={m.id}
                      className="group/mark absolute top-1/2 grid size-6 -translate-1/2 place-items-center"
                      style={{ left: share(ganttSpan(win, m.targetDate as string).left) }}
                      onPointerEnter={(e) => setTip({ ...point(e), milestone: m })}
                      onPointerLeave={hide}
                    >
                      <span
                        className={cn(
                          'size-2.5 rotate-45 rounded-[2px] ring-2 ring-card transition-transform duration-200 ease-out-soft group-hover/mark:scale-125',
                          MILESTONE_FILL[m.status],
                        )}
                      />
                      <span className="sr-only">
                        {t('milestoneLabel', {
                          title: m.title,
                          date: formatDate(m.targetDate as string),
                          state: tMilestone(m.status, { days: m.daysLate }),
                        })}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {route.stages.map((stage) => {
              const steps = rows.filter(({ step }) => step.stage === stage.no);
              if (steps.length === 0) return null;
              return (
                <div key={stage.no} className="border-b border-border last:border-b-0">
                  <div className="flex h-8">
                    <div className="sticky left-0 z-30 flex w-(--gantt-label) shrink-0 items-end border-r border-border bg-card pb-1 pl-5">
                      <span className="group-label whitespace-nowrap">
                        {tTimeline('stage', { no: stage.no, name: stage.name })}
                      </span>
                    </div>
                  </div>
                  {steps.map(({ step, bar }) => {
                    const first = bar.parts[0];
                    const last = bar.parts.at(-1);
                    const finished = step.status === 'approved' || step.status === 'done';
                    return (
                      <div
                        key={step.key}
                        className="group/row flex h-8"
                        onPointerMove={(e) => setTip({ ...point(e), step })}
                        onPointerLeave={hide}
                      >
                        <div className="sticky left-0 z-30 flex w-(--gantt-label) shrink-0 border-r border-border items-center bg-card pr-3 pl-5 transition-colors duration-150 group-hover/row:bg-secondary">
                          <Link
                            href={`/projects/${projectId}?step=${step.key}`}
                            aria-label={t('open', { step: stepLabel(step.key), name: step.name })}
                            onFocus={(e) => {
                              const box = e.currentTarget.getBoundingClientRect();
                              setTip({ x: box.right, top: box.top, bottom: box.bottom, step });
                            }}
                            onBlur={hide}
                            className={cn(
                              'min-w-0 truncate rounded-md text-[13px] outline-none hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/30',
                              (finished || step.status === 'cancelled') && 'text-muted-foreground',
                            )}
                          >
                            <span className="mr-1.5 font-mono text-xs text-muted-foreground">
                              {stepLabel(step.key)}
                            </span>
                            {step.name}
                          </Link>
                        </div>
                        <div
                          aria-hidden
                          className="relative flex-1 transition-colors duration-150 group-hover/row:bg-secondary"
                        >
                          {bar.plan && (
                            <span
                              className="absolute top-1/2 h-[18px] min-w-1.5 -translate-y-1/2 rounded-md bg-chart-plan"
                              style={{
                                left: share(ganttSpan(win, bar.plan.start, bar.plan.end).left),
                                width: share(ganttSpan(win, bar.plan.start, bar.plan.end).width),
                              }}
                            />
                          )}
                          {first && last && (
                            <span
                              className="absolute top-1/2 flex h-2.5 min-w-1.5 -translate-y-1/2 gap-px overflow-hidden rounded-[4px]"
                              style={{
                                left: share(ganttSpan(win, first.start, last.end).left),
                                width: share(ganttSpan(win, first.start, last.end).width),
                              }}
                            >
                              {bar.parts.map((p) => (
                                <span
                                  key={p.start}
                                  className={cn('min-w-0.5', partFill(p))}
                                  style={{ flex: `${calendarDaysBetween(p.start, p.end) + 1} 0 0` }}
                                />
                              ))}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {todayAt !== null && (
              <div
                aria-hidden
                className="pointer-events-none absolute top-11 right-0 bottom-0 left-(--gantt-label) z-20"
              >
                <span
                  className="absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full bg-foreground/80"
                  style={{ left: share(todayAt) }}
                />
              </div>
            )}
          </div>
        </div>
      </figure>

      {tip &&
        createPortal(
          <div
            role="presentation"
            className={cn(
              'pointer-events-none fixed z-50 grid w-max max-w-72 animate-fade gap-0.5 rounded-xl bg-foreground px-3 py-2.5 text-xs leading-relaxed text-background shadow-float',
              // Under the row, or over it where the page ends below.
              tip.bottom > window.innerHeight - 170 && '-translate-y-full',
            )}
            style={{
              left: Math.max(8, Math.min(tip.x + 14, window.innerWidth - 300)),
              top: tip.bottom > window.innerHeight - 170 ? tip.top - 6 : tip.bottom + 6,
            }}
          >
            {'step' in tip ? (
              stepTip(tip.step)
            ) : (
              <>
                <p className="text-[13px] font-semibold">{tip.milestone.title}</p>
                <p className="text-background/75">
                  {t('tip.target', { date: formatDate(tip.milestone.targetDate as string) })}
                </p>
                <p className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      'size-2 rotate-45 rounded-[1px] ring-1 ring-background/50',
                      MILESTONE_FILL[tip.milestone.status],
                    )}
                  />
                  {tMilestone(tip.milestone.status, { days: tip.milestone.daysLate })}
                </p>
              </>
            )}
          </div>,
          document.body,
        )}
    </section>
  );
}
