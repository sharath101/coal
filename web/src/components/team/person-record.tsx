'use client';

import type { MeasurePeriod, PersonRecord as Record } from '@coal/shared';
import { Printer } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { HealthDot } from '@/components/health-badge';
import { Stat, useMeasureText } from '@/components/team/measure';
import { MonthBars } from '@/components/team/month-bars';
import { PeriodPicker } from '@/components/team/period';
import { WorkListDialog, type WorkListKey } from '@/components/team/work-list';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

const REASONS = [
  'themselves',
  'someoneElse',
  'aPerson',
  'aRole',
  'outside',
  'reasonGiven',
  'noReason',
] as const;

/**
 * One person's record (docs/my-team.md): who they are, four numbers for the period with what
 * each is counted from, finished work month by month, where they stand right now, why late work
 * was late, and their projects. Every number opens the rows it counts. "Print summary" prints
 * the page as it stands, without the bar and the buttons.
 */
export function PersonRecord({
  record,
  period,
  onPeriod,
}: {
  record: Record;
  period: MeasurePeriod;
  onPeriod: (period: MeasurePeriod) => void;
}) {
  const t = useTranslations('team');
  const text = useMeasureText();
  const [list, setList] = useState<WorkListKey | null>(null);
  const { person, now, current, previous } = record;
  const before = t(`periodBefore.${period}`);
  const onTime = text.onTime(current);
  const sentBack = text.sentBack(current);
  const signing = text.signing(current);
  const opens = text.t('opens');
  const stretch = t('window', {
    from: formatDate(record.window.from),
    to: formatDate(record.window.to),
  });
  const lateFinishes = REASONS.reduce((n, key) => n + record.lateReasons[key], 0);
  const finishedInMonths = record.months.some((m) => m.onTime + m.late + m.undated > 0);

  return (
    <div className="grid gap-6">
      <p className="hidden text-sm text-muted-foreground print:block">
        {t('person.printed', {
          name: person.name,
          from: formatDate(record.window.from),
          to: formatDate(record.window.to),
        })}
      </p>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid gap-1.5">
          <h1 className="page-title">{person.name}</h1>
          <p className="text-[15px] text-muted-foreground">
            {[
              person.productLine
                ? t('person.positionOfLine', {
                    title: person.position.title,
                    line: person.productLine.name,
                  })
                : person.position.title,
              record.reportsTo
                ? t('person.reportsTo', {
                    name: record.reportsTo.name,
                    title: record.reportsTo.positionTitle,
                  })
                : t('person.reportsToNobody'),
            ].join(' · ')}
          </p>
          {record.isMe && <p className="text-sm text-muted-foreground">{t('person.mine')}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <PeriodPicker period={period} onChange={onPeriod} />
          <Button variant="secondary" onClick={() => globalThis.print()}>
            <Printer className="size-4" aria-hidden />
            {t('person.print')}
          </Button>
        </div>
      </header>

      <section className="surface grid gap-5 p-5 sm:p-6" aria-label={stretch}>
        <p className="group-label">{stretch}</p>
        <div className="grid grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-4">
          <Stat
            label={text.t('onTime')}
            value={onTime.value}
            basis={onTime.basis}
            change={text.onTimeChange(current, previous, period, before)}
            onOpen={() => setList('finished')}
            opensLabel={opens}
          />
          <Stat
            label={text.t('lateNow')}
            value={String(now.late)}
            danger={now.late > 0}
            basis={text.lateNow(now).basis}
            onOpen={() => setList('late')}
            opensLabel={opens}
          />
          <Stat
            label={text.t('sentBack')}
            value={sentBack.value}
            basis={sentBack.basis}
            onOpen={() => setList('sentBack')}
            opensLabel={opens}
          />
          <Stat
            label={text.t('signing')}
            value={signing.value}
            basis={signing.basis}
            change={
              previous.signing.averageDays === null
                ? null
                : text.t('signingWas', { value: previous.signing.averageDays, before })
            }
            onOpen={() => setList('signed')}
            opensLabel={opens}
          />
        </div>
        {(current.lateDays || current.daysPerTask) && (
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            {[
              current.lateDays && t('person.lateDays', current.lateDays),
              current.daysPerTask && t('person.daysPerTask', current.daysPerTask),
            ]
              .filter(Boolean)
              .join(' ')}
          </p>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <section className="surface grid content-start gap-4 p-5 sm:p-6" aria-labelledby="months">
          <h2 id="months" className="section-title">
            {t('person.months')}
          </h2>
          {finishedInMonths ? (
            <MonthBars months={record.months} />
          ) : (
            <p className="well px-4 py-6 text-center text-sm text-muted-foreground">
              {t('person.monthsNone')}
            </p>
          )}
        </section>

        <section className="surface grid content-start gap-5 p-5 sm:p-6" aria-labelledby="now">
          <h2 id="now" className="section-title">
            {t('person.now')}
          </h2>
          <div className="grid grid-cols-2 gap-x-6 gap-y-5">
            <Stat
              size="sm"
              label={t('person.open')}
              value={String(now.open)}
              onOpen={() => setList('open')}
              opensLabel={opens}
            />
            <Stat size="sm" label={t('person.dueThisWeek')} value={String(now.dueThisWeek)} />
            <Stat size="sm" label={t('person.withSigner')} value={String(now.withSigner)} />
            <Stat
              size="sm"
              label={t('person.signaturesWaiting')}
              value={String(now.signatures.waiting)}
              danger={now.signatures.late > 0}
              basis={
                now.signatures.late > 0
                  ? t('person.signaturesWaitingLate', { count: now.signatures.late })
                  : undefined
              }
              onOpen={() => setList('signatures')}
              opensLabel={opens}
            />
            {now.toAssign.waiting > 0 && (
              <Stat
                size="sm"
                label={t('person.toAssign')}
                value={String(now.toAssign.waiting)}
                danger={now.toAssign.late > 0}
                basis={
                  now.toAssign.late > 0
                    ? t('person.toAssignLate', { count: now.toAssign.late })
                    : undefined
                }
              />
            )}
          </div>
        </section>
      </div>

      <div className={cn('grid gap-6', lateFinishes > 0 && 'lg:grid-cols-2')}>
        {lateFinishes > 0 && (
          <section className="surface grid content-start gap-3 p-5 sm:p-6" aria-labelledby="why">
            <div className="grid gap-1">
              <h2 id="why" className="section-title">
                {t('person.why')}
              </h2>
              <p className="text-sm text-muted-foreground">{t('person.whyIntro')}</p>
            </div>
            <ul className="grid gap-1.5 text-[15px]">
              {REASONS.filter((key) => record.lateReasons[key] > 0).map((key) => (
                <li key={key} className="well px-3.5 py-2">
                  {t(`reasons.${key}`, { count: record.lateReasons[key] })}
                </li>
              ))}
            </ul>
            {record.lateReasons.confirmed > 0 && (
              <p className="text-[13px] text-muted-foreground">
                {t('reasons.confirmed', { count: record.lateReasons.confirmed })}
              </p>
            )}
            <div className="print:hidden">
              <Button variant="secondary" size="sm" onClick={() => setList('finishedLate')}>
                {t('person.showLate')}
              </Button>
            </div>
          </section>
        )}

        <section className="surface grid content-start gap-3 p-5 sm:p-6" aria-labelledby="projects">
          <h2 id="projects" className="section-title">
            {t('person.projects')}
          </h2>
          {record.projects.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('person.projectsNone')}</p>
          ) : (
            <ul className="grid gap-1.5">
              {record.projects.map((project) => (
                <li key={project.id}>
                  <Link
                    href={`/projects/${project.id}`}
                    className="well flex items-center gap-2.5 px-3.5 py-2 text-[15px] transition-colors duration-200 outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/30"
                  >
                    <HealthDot health={project.health} />
                    <span className="font-semibold">{project.code}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {project.name}
                    </span>
                    {project.leads && (
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {t('person.leads')}
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <WorkListDialog
        personId={person.id}
        personName={person.name}
        period={period}
        list={list}
        onClose={() => setList(null)}
      />
    </div>
  );
}
