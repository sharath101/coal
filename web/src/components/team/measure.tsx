'use client';

import { percentOf, type MeasurePeriod, type NowMeasures, type PeriodMeasures } from '@coal/shared';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

type Rate = PeriodMeasures['onTime'];

/**
 * The words of the measures (docs/my-team.md#the-measures), so a card and a record say a number
 * the same way. A share is a percentage only when it is counted from enough; under that it is
 * the count itself.
 */
export function useMeasureText() {
  const t = useTranslations('team.stats');
  const share = (rate: Rate): string => {
    if (rate.of === 0) return t('none');
    const percent = percentOf(rate);
    return percent === null
      ? t('countOf', { n: rate.n, of: rate.of })
      : t('percent', { value: percent });
  };
  return {
    t,
    share,
    onTime: (m: PeriodMeasures) => ({
      value: share(m.onTime),
      basis:
        m.onTime.of === 0 ? t('onTimeNone') : t('onTimeBasis', { n: m.onTime.n, of: m.onTime.of }),
    }),
    lateNow: (now: NowMeasures) => ({
      value: String(now.late),
      basis: now.late > 0 ? t('lateOldest', { days: now.oldestLateDays }) : t('lateNone'),
    }),
    /** Sent back by a signer, and reopened by whoever gave it: both mean it was not right the first time. */
    sentBack: (m: PeriodMeasures) => {
      const { submitted, returned, reopened } = m.sentBack;
      return {
        value: submitted === 0 && reopened === 0 ? t('none') : String(returned + reopened),
        basis: [
          submitted === 0 ? t('sentBackNone') : t('sentBackBasis', { returned, submitted }),
          ...(reopened > 0 ? [t('reopened', { count: reopened })] : []),
        ].join(' · '),
      };
    },
    signing: (m: PeriodMeasures) => ({
      value:
        m.signing.averageDays === null ? t('none') : t('days', { value: m.signing.averageDays }),
      basis:
        m.signing.answered === 0
          ? t('signingNone')
          : t('signingBasis', { n: m.signing.inWindow.n, of: m.signing.inWindow.of }),
    }),
    /** How the on-time share moved from the period before, in words; null when there is nothing to say. */
    onTimeChange: (
      now: PeriodMeasures,
      before: PeriodMeasures,
      period: MeasurePeriod,
      name: string,
    ) => {
      const a = percentOf(now.onTime);
      const b = percentOf(before.onTime);
      if (before.onTime.of === 0) return t('wasNone', { before: name });
      if (a === null || b === null)
        return t('was', { n: before.onTime.n, of: before.onTime.of, before: name });
      if (a === b) return t('same', { before: name });
      return t(a > b ? 'up' : 'down', { points: Math.abs(a - b), before: name });
    },
  };
}

/**
 * One number of a record: a large value over its name, what it is counted from, and how it moved.
 * Red only for a fact that needs someone (work that is late now), never for a share. Pressed, it
 * opens the list it counts.
 */
export function Stat({
  label,
  value,
  basis,
  change,
  danger = false,
  size = 'md',
  onOpen,
  opensLabel,
}: {
  label: string;
  value: string;
  basis?: string | undefined;
  change?: string | null | undefined;
  danger?: boolean;
  size?: 'sm' | 'md';
  onOpen?: (() => void) | undefined;
  opensLabel?: string;
}) {
  const body: ReactNode = (
    <>
      <span className="text-[13px] leading-tight font-medium text-muted-foreground">{label}</span>
      <span
        className={cn(
          'font-heading leading-none font-bold tracking-tight',
          size === 'md' ? 'text-[30px]' : 'text-[20px]',
          danger ? 'text-bad-foreground' : 'text-foreground',
        )}
      >
        {value}
      </span>
      {basis && <span className="text-[13px] leading-snug text-muted-foreground">{basis}</span>}
      {change && <span className="text-xs leading-snug text-muted-foreground">{change}</span>}
    </>
  );
  if (!onOpen) return <div className="flex flex-col gap-1.5">{body}</div>;
  return (
    <button
      type="button"
      onClick={onOpen}
      title={opensLabel}
      className="-m-2.5 flex cursor-pointer flex-col gap-1.5 rounded-xl p-2.5 text-left transition-colors duration-200 outline-none hover:bg-background focus-visible:ring-[3px] focus-visible:ring-ring/30 active:bg-muted print:m-0 print:p-0"
    >
      {body}
    </button>
  );
}
