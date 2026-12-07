'use client';

import { useTranslations } from 'next-intl';
import { ProblemMessage } from '@/components/problem-message';
import { Pill } from '@/components/status-badge';
import { CardLoading, CardRows, type CardProps } from '@/components/widgets/card-rows';
import { useWidgetText } from '@/components/widgets/count-stats';
import { panelOf } from '@/components/widgets/panel-state';
import { TONE_NUMBER } from '@/components/widgets/widget-parts';
import { cardParams, useWidget } from '@/lib/queries';
import { cn } from '@/lib/utils';

/** The numbers shown as tiles, in this order. How long the oldest signature has waited sits under "to sign". */
const TILES = ['late', 'dueThisWeek', 'toSign', 'toAssign', 'toConfirm'] as const;
/** Most people never have any of these: the tile shows only when there is something. */
const ONLY_WHEN_ANY: readonly string[] = ['toAssign', 'toConfirm'];

/**
 * My work: the first thing on everyone's Dashboard (P147). A few numbers say how much waits for
 * me, and pressing one opens that list; under them, what to do next, my tasks and my signatures
 * together, the earliest due first.
 */
export function MyWork({ info, card, onOpen }: CardProps) {
  const t = useTranslations('widgets');
  const { name, count } = useWidgetText(info.key);
  const widget = useWidget(info.key, cardParams(card));
  const data = widget.data;
  const countOf = (key: string) => data?.counts.find((c) => c.key === key);
  const oldest = countOf('oldestDays')?.value ?? 0;
  // Nothing to assign or to confirm is the usual case: those tiles show when there is something.
  const tiles = TILES.flatMap((key) => {
    const c = countOf(key);
    return c && (!ONLY_WHEN_ANY.includes(key) || (c.value ?? 0) > 0) ? [c] : [];
  });
  const headingId = `card-${card.id}`;

  return (
    <section
      aria-labelledby={headingId}
      className="surface grid cursor-pointer gap-5 p-5 transition-shadow duration-300 ease-out-soft hover:shadow-card-hover sm:p-6"
      // My work has no panel of its own: pressing it anywhere but a number or a row opens My tasks.
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('a,button')) {
          onOpen({ key: 'my-tasks', tab: null, filters: {} });
        }
      }}
    >
      <h2 id={headingId} className="section-title">
        {name}
      </h2>

      <ProblemMessage error={widget.error} />
      {!data && !widget.error && <CardLoading />}
      {data && (
        <div className="grid animate-rise gap-5">
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
            {tiles.map((c) => (
              <li key={c.key}>
                <button
                  type="button"
                  onClick={() => c.opens && onOpen(panelOf(c.opens))}
                  className="well flex h-full w-full flex-col gap-1.5 px-4 py-3.5 text-left transition-[background-color,translate] duration-200 ease-out-soft outline-none hover:-translate-y-0.5 hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/30 active:translate-y-0"
                >
                  <span
                    className={cn(
                      'font-heading text-[34px] leading-none font-bold tracking-tight',
                      TONE_NUMBER[c.tone],
                    )}
                  >
                    {c.value ?? t('noValue')}
                  </span>
                  <span className="text-sm font-semibold">{count(c.key)}</span>
                  {c.key === 'toSign' && (c.value ?? 0) > 0 && (
                    <span className="text-xs text-muted-foreground">
                      {t('oldest', { count: oldest })}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>

          <div className="grid gap-2">
            <h3 className="group-label px-3.5">{t('nextUp')}</h3>
            {data.rows.length === 0 ? (
              <p className="well px-4 py-6 text-center text-sm text-muted-foreground">
                {t(`empty.${info.key}`)}
              </p>
            ) : (
              <CardRows
                info={info}
                rows={data.rows}
                lead={(row) => (
                  <span className="relative mt-px w-12 shrink-0">
                    <Pill tone={row.cells.what === 'signature' ? 'active' : 'neutral'}>
                      {t(row.cells.what === 'signature' ? 'workKind.signature' : 'workKind.task')}
                    </Pill>
                  </span>
                )}
              />
            )}
            {data.total > data.rows.length && (
              <p className="px-3.5 text-[13px] text-muted-foreground">
                {t('workMore', { count: data.total - data.rows.length })}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
