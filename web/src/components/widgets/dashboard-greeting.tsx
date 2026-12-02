'use client';

import type { WidgetData } from '@coal/shared';
import { useTranslations } from 'next-intl';
import { hourIst, todayInWords } from '@/lib/format';
import { useWidget, useWidgetLayout } from '@/lib/queries';

const countOf = (data: WidgetData | undefined, key: string): number =>
  data?.counts.find((c) => c.key === key)?.value ?? 0;

/**
 * The top of the Dashboard: the day, a greeting, and one sentence that answers "what needs me
 * now?" before any widget is read (P144). Its numbers are the counts of the My tasks and Waiting
 * for my signature widgets, so the sentence and the cards never disagree.
 */
export function DashboardGreeting({ name }: { name: string }) {
  const t = useTranslations('dashboard');
  const layout = useWidgetLayout();
  const order = layout.data?.layout ?? [];
  const hasTasks = order.includes('my-tasks');
  const hasSignatures = order.includes('waiting-signature');
  const tasks = useWidget('my-tasks', { view: 'compact' }, hasTasks);
  const signatures = useWidget('waiting-signature', { view: 'compact' }, hasSignatures);

  const hour = hourIst();
  const greeting =
    hour < 12 ? 'greetingMorning' : hour < 17 ? 'greetingAfternoon' : 'greetingEvening';
  const late = countOf(tasks.data, 'overdue');
  const waiting = countOf(signatures.data, 'waiting');
  // Nothing is said until every number it rests on has arrived.
  const ready =
    (hasTasks || hasSignatures) && (!hasTasks || tasks.data) && (!hasSignatures || signatures.data);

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
        </p>
      )}
    </div>
  );
}
