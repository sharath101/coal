'use client';

import { MEASURE_PERIODS, type MeasurePeriod } from '@coal/shared';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

const DEFAULT: MeasurePeriod = '3m';

/** The period My team looks over. It lives in the URL, so a page can be linked to as it stands. */
export function usePeriod(): [MeasurePeriod, (period: MeasurePeriod) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const period = MEASURE_PERIODS.find((p) => p === params.get('period')) ?? DEFAULT;
  const set = (next: MeasurePeriod) => {
    const query = new URLSearchParams(params);
    if (next === DEFAULT) query.delete('period');
    else query.set('period', next);
    const text = query.toString();
    router.replace(text ? `${pathname}?${text}` : pathname, { scroll: false });
  };
  return [period, set];
}

/** A link to a person's record or a team, keeping the period. */
export const teamHref = (path: string, period: MeasurePeriod) =>
  period === DEFAULT ? path : `${path}?period=${period}`;

/** The last 3, 6 or 12 months, as a row of three to pick from. */
export function PeriodPicker({
  period,
  onChange,
}: {
  period: MeasurePeriod;
  onChange: (period: MeasurePeriod) => void;
}) {
  const t = useTranslations('team.period');
  return (
    <div
      role="radiogroup"
      aria-label={t('label')}
      className="inline-flex gap-1 rounded-xl bg-secondary p-1 print:hidden"
    >
      {MEASURE_PERIODS.map((p) => (
        <button
          key={p}
          type="button"
          role="radio"
          aria-checked={p === period}
          onClick={() => onChange(p)}
          className={cn(
            'h-8 cursor-pointer rounded-[9px] px-3.5 text-[13px] font-semibold whitespace-nowrap text-muted-foreground transition-[background-color,box-shadow,color] duration-200 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30',
            p === period && 'bg-card text-foreground shadow-pill',
          )}
        >
          {t(p)}
        </button>
      ))}
    </div>
  );
}
