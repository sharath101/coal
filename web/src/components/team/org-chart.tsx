'use client';

import type { MeasurePeriod, OrgChartBox, TeamChart } from '@coal/shared';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { Initial } from '@/components/team/initial';
import { teamHref } from '@/components/team/period';
import { cn } from '@/lib/utils';

/** Who sees the whole chart; the API refuses anyone else (`team.chart` in the rules). */
export const WHOLE_CHART_ROLES: readonly string[] = ['vp', 'board'];

type Children = Map<string, OrgChartBox[]>;

/** One person in a box: a link to their record when the viewer may open it. */
function PersonRow({
  person,
  period,
}: {
  person: OrgChartBox['people'][number];
  period: MeasurePeriod;
}) {
  const t = useTranslations('team');
  const inside = (
    <>
      <Initial name={person.name} className="size-7 text-xs" />
      <span className="grid min-w-0 flex-1 leading-tight">
        <span className="truncate text-sm font-semibold">{person.name}</span>
        {person.title && (
          <span className="truncate text-xs text-muted-foreground">{person.title}</span>
        )}
      </span>
      {person.me && (
        <span className="shrink-0 rounded-full bg-info px-2 py-0.5 text-[11px] font-semibold text-info-foreground">
          {t('you')}
        </span>
      )}
    </>
  );
  const row = '-mx-1.5 flex items-center gap-2 rounded-lg px-1.5 py-1';
  return (
    <li>
      {person.opens ? (
        <Link
          href={teamHref(`/team/${person.id}`, period)}
          aria-label={t('orgChart.openPerson', { name: person.name })}
          className={cn(
            row,
            'transition-colors duration-200 outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/30 active:bg-secondary',
          )}
        >
          {inside}
        </Link>
      ) : (
        <div className={row}>{inside}</div>
      )}
    </li>
  );
}

/** A box: the position, its product line, the people in it, open seats and how many are below. */
function Box({
  box,
  period,
  manages,
  className,
}: {
  box: OrgChartBox;
  period: MeasurePeriod;
  manages: boolean;
  className?: string;
}) {
  const t = useTranslations('team.orgChart');
  const mine = box.people.some((p) => p.me);
  const notes = [
    ...(box.openSeats ? [t('openSeats', { count: box.openSeats })] : []),
    ...(manages && box.below > 0 ? [t('below', { count: box.below })] : []),
  ];
  return (
    <div
      className={cn(
        'surface grid gap-2 p-3 text-left',
        mine && 'ring-2 ring-primary/35',
        className,
      )}
    >
      <div className="grid gap-0.5">
        <p className="text-[13px] leading-tight font-bold">{box.title ?? t('board')}</p>
        {box.productLine && <p className="group-label leading-tight">{box.productLine.name}</p>}
      </div>
      {box.people.length > 0 ? (
        <ul className="grid gap-0.5">
          {box.people.map((person) => (
            <PersonRow key={person.id} person={person} period={period} />
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-muted-foreground italic">{t('empty')}</p>
      )}
      {notes.length > 0 && (
        <p className="border-t pt-2 text-xs text-muted-foreground">{notes.join(' · ')}</p>
      )}
    </div>
  );
}

/** Boxes with nobody under them, in one column on a rail. */
function Stack({
  boxes,
  period,
  className,
}: {
  boxes: OrgChartBox[];
  period: MeasurePeriod;
  className?: string;
}) {
  return (
    <ul className={cn('org-stack', className)}>
      {boxes.map((box) => (
        <li key={box.id} className="org-leaf">
          <Box box={box} period={period} manages={false} />
        </li>
      ))}
    </ul>
  );
}

/** A box and everything under it. */
function Node({ box, kids, period }: { box: OrgChartBox; kids: Children; period: MeasurePeriod }) {
  const under = kids.get(box.id) ?? [];
  const isLeaf = (b: OrgChartBox) => (kids.get(b.id) ?? []).length === 0;
  const leaves = under.filter(isLeaf);
  return (
    <li className="org-node">
      <Box box={box} period={period} manages={under.length > 0} className="w-(--org-box)" />
      {under.length > 0 &&
        (leaves.length === under.length && leaves.length > 1 ? (
          // Nobody under any of them: one column on a rail, so the chart stays narrow.
          <Stack boxes={leaves} period={period} />
        ) : (
          <Level boxes={under} kids={kids} period={period} />
        ))}
    </li>
  );
}

/** One level: branching boxes side by side, and the leaves beside them sharing one column. */
function Level({
  boxes,
  kids,
  period,
}: {
  boxes: OrgChartBox[];
  kids: Children;
  period: MeasurePeriod;
}) {
  const isLeaf = (b: OrgChartBox) => (kids.get(b.id) ?? []).length === 0;
  const leaves = boxes.filter(isLeaf);
  const grouped = leaves.length > 1 && leaves.length < boxes.length;
  const firstLeaf = leaves[0]?.id;
  return (
    <ul className="org-level">
      {boxes.map((box) => {
        if (grouped && isLeaf(box)) {
          if (box.id !== firstLeaf) return null;
          return (
            <li key={box.id} className="org-node org-group">
              <Stack boxes={leaves} period={period} />
            </li>
          );
        }
        return <Node key={box.id} box={box} kids={kids} period={period} />;
      })}
    </ul>
  );
}

/**
 * The whole org chart (docs/my-team.md#the-org-chart), from the Board down, level by level. The
 * lines are drawn by the `org-*` styles in globals.css; the boxes are the page's surfaces. Below
 * it, apart, the departments R&D works with.
 */
export function OrgChart({ chart, period }: { chart: TeamChart; period: MeasurePeriod }) {
  const t = useTranslations('team.orgChart');
  const kids: Children = new Map();
  for (const box of chart.boxes) {
    if (box.parentId) kids.set(box.parentId, [...(kids.get(box.parentId) ?? []), box]);
  }
  const roots = chart.boxes.filter((b) => b.parentId === null);
  // Wider than the screen (a phone): open on the top of the chart, which is in the middle.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, []);
  return (
    <div className="grid gap-10">
      <div ref={scroller} className="-mx-4 overflow-x-auto px-4 pt-1 pb-4 sm:-mx-8 sm:px-8">
        <div className="org-tree" role="group" aria-label={t('label')}>
          <Level boxes={roots} kids={kids} period={period} />
        </div>
      </div>
      {chart.outside.length > 0 && (
        <section className="grid gap-3" aria-labelledby="org-outside">
          <div className="grid gap-1">
            <h2 id="org-outside" className="section-title">
              {t('outside')}
            </h2>
            <p className="text-sm text-muted-foreground">{t('outsideIntro')}</p>
          </div>
          <ul className="flex flex-wrap gap-3">
            {chart.outside.map((box) => (
              <li key={box.id}>
                <Box box={box} period={period} manages={false} className="w-44" />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
