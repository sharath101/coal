'use client';

import type { PersonRecord } from '@coal/shared';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { todayIst } from '@/lib/format';
import { cn } from '@/lib/utils';

type Month = PersonRecord['months'][number];

/** The parts of a column, from the baseline up. Each has a name in the legend and its own fill. */
const PARTS = [
  { key: 'onTime', fill: 'bg-chart-on-time' },
  { key: 'late', fill: 'bg-chart-late' },
  { key: 'undated', fill: 'bg-chart-undated' },
] as const;

/** The plot is this tall; the tallest month fills it. */
const PLOT_PX = 104;

const monthName = (key: string, long = false) =>
  new Intl.DateTimeFormat('en-IN', { month: long ? 'long' : 'short', timeZone: 'UTC' }).format(
    new Date(`${key}-01T00:00:00Z`),
  );

/**
 * Finished work month by month: a column for each month, on time at the bottom, late above it,
 * work with no due date on top. The legend names the parts, each column carries its total, the
 * numbers of a month show under the pointer or on focus, and a table says the same to a screen
 * reader. Drawn by hand: the website has no chart library.
 */
export function MonthBars({ months }: { months: Month[] }) {
  const t = useTranslations('team.chart');
  const [active, setActive] = useState<string | null>(null);
  const total = (m: Month) => m.onTime + m.late + m.undated;
  const most = Math.max(1, ...months.map(total));
  const thisMonth = todayIst().slice(0, 7);
  const name = (m: Month, long = false) =>
    m.month === thisMonth
      ? t('soFar', { month: monthName(m.month, long) })
      : monthName(m.month, long);
  const shown = PARTS.filter((p) => months.some((m) => m[p.key] > 0));

  return (
    <figure className="grid gap-3">
      <ul aria-hidden className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {shown.map((p) => (
          <li key={p.key} className="flex items-center gap-1.5">
            <span className={cn('size-2.5 rounded-[3px]', p.fill)} />
            {t(p.key)}
          </li>
        ))}
      </ul>

      <div aria-hidden className="flex items-end gap-1 border-b border-border sm:gap-2">
        {months.map((m) => {
          const parts = PARTS.filter((p) => m[p.key] > 0);
          return (
            <div
              key={m.month}
              className="relative flex min-w-0 flex-1 flex-col items-center"
              onPointerEnter={() => setActive(m.month)}
              onPointerLeave={() => setActive(null)}
            >
              {active === m.month && total(m) > 0 && (
                <div className="pointer-events-none absolute bottom-full z-10 mb-1 w-max max-w-44 animate-fade rounded-lg bg-foreground px-2.5 py-1.5 text-xs leading-relaxed text-background shadow-float">
                  <p className="font-semibold">{name(m, true)}</p>
                  {parts.map((p) => (
                    <p key={p.key} className="flex items-center gap-1.5">
                      <span
                        className={cn('size-2 rounded-[2px] ring-1 ring-background/40', p.fill)}
                      />
                      {t(p.key)}
                      <span className="ml-auto pl-3 font-semibold tabular-nums">{m[p.key]}</span>
                    </p>
                  ))}
                </div>
              )}
              <span className="mb-1 h-4 text-xs font-semibold tabular-nums">
                {total(m) > 0 ? total(m) : ''}
              </span>
              <div
                className="flex w-full max-w-6 flex-col-reverse gap-0.5"
                style={{ height: PLOT_PX }}
              >
                {parts.map((p, index) => (
                  <span
                    key={p.key}
                    style={{ height: `${(m[p.key] / most) * 100}%` }}
                    className={cn(
                      'min-h-1 w-full transition-[height] duration-300 ease-out-soft',
                      p.fill,
                      // Rounded where the column ends, square on the baseline.
                      index === parts.length - 1 && 'rounded-t-[4px]',
                    )}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <div aria-hidden className="flex gap-1 sm:gap-2">
        {months.map((m) => (
          <span
            key={m.month}
            className={cn(
              'min-w-0 flex-1 truncate text-center text-xs text-muted-foreground',
              m.month === thisMonth && 'font-semibold text-foreground',
            )}
          >
            {monthName(m.month)}
          </span>
        ))}
      </div>

      <table className="sr-only">
        <thead>
          <tr>
            <th>{t('tableMonth')}</th>
            {PARTS.map((p) => (
              <th key={p.key}>{t(p.key)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {months.map((m) => (
            <tr key={m.month}>
              <th>{name(m, true)}</th>
              {PARTS.map((p) => (
                <td key={p.key}>{m[p.key]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
