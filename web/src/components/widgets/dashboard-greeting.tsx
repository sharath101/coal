'use client';

import { isNarrowed, type WidgetData } from '@coal/shared';
import { useTranslations } from 'next-intl';
import { hourIst, todayInWords } from '@/lib/format';
import { cardParams, useWidget, useWidgetLayout } from '@/lib/queries';

const countOf = (data: WidgetData | undefined, key: string): number =>
  data?.counts.find((c) => c.key === key)?.value ?? 0;

/**
 * The top of the Dashboard: the day, a greeting, and one sentence that says what waits for me
 * before any card is read (P144), and for someone whose page shows the projects, how many are off
 * track (P147). Its numbers are those of the cards under it, asked for the same way, so the
 * sentence and the cards never disagree.
 */
export function DashboardGreeting({ name }: { name: string }) {
  const t = useTranslations('dashboard');
  const layout = useWidgetLayout();
  const cards = layout.data?.cards ?? [];
  const workCard = cards.find((c) => c.widget === 'my-work');
  // The card of every project, not one narrowed to a line: the sentence is about all of them.
  const projectsCard = cards.find((c) => c.widget === 'pipeline' && !isNarrowed(c));
  const work = useWidget(
    'my-work',
    workCard ? cardParams(workCard) : { view: 'compact' },
    !!workCard,
  );
  const projects = useWidget(
    'pipeline',
    projectsCard ? cardParams(projectsCard) : { view: 'compact' },
    !!projectsCard,
  );

  const hour = hourIst();
  const greeting =
    hour < 12 ? 'greetingMorning' : hour < 17 ? 'greetingAfternoon' : 'greetingEvening';
  const late = countOf(work.data, 'late');
  const waiting = countOf(work.data, 'toSign');
  const offTrack = countOf(projects.data, 'offTrack');
  // Nothing is said until every number it rests on has arrived.
  const ready = !!work.data && (!projectsCard || !!projects.data);

  return (
    <div className="grid gap-2">
      <p className="text-[13px] font-medium text-muted-foreground">{todayInWords()}</p>
      <h1 className="text-3xl leading-[1.1] font-bold tracking-[-0.03em] sm:text-4xl">
        {t(greeting, { name })}
      </h1>
      {ready && (
        <p className="max-w-[60ch] animate-rise text-base text-muted-foreground">
          {late > 0 && waiting > 0
            ? t('summaryBoth', { late, waiting })
            : late > 0
              ? t('summaryLate', { late })
              : waiting > 0
                ? t('summaryWaiting', { waiting })
                : t('summaryClear')}
          {offTrack > 0 && ` ${t('summaryOffTrack', { count: offTrack })}`}
        </p>
      )}
    </div>
  );
}
