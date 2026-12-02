'use client';

import type { WidgetKey } from '@coal/shared';
import { ArrowRight, ArrowUpRight, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { HealthBadge, type Health } from '@/components/health-badge';
import { LineHeading } from '@/components/line-heading';
import { ProblemMessage } from '@/components/problem-message';
import { useCellText } from '@/components/widgets/cells';
import { useWidgetText, CountStats } from '@/components/widgets/count-stats';
import { groupRows, subtitleOf } from '@/components/widgets/group-rows';
import { RowBadges, StageStrip, TONE_META } from '@/components/widgets/widget-parts';
import { Button } from '@/components/ui/button';
import { useWidget, type WidgetInfo } from '@/lib/queries';
import { workstationHref } from '@/lib/workstation';
import { cn } from '@/lib/utils';

/** The cells shown under a row on the compact card: the date or number that matters most. */
const COMPACT_CELLS: Record<WidgetKey, string[]> = {
  'my-tasks': ['due', 'waitingOn'],
  'waiting-signature': ['row', 'waiting'],
  'coming-up': ['starts'],
  'upcoming-checkpoints': ['date'],
  'my-projects': ['next', 'milestone', 'milestoneDue'],
  pipeline: ['launch'],
  'delays-risks': ['forecast'],
  'team-workload': ['open', 'overdue'],
  'how-its-going': ['onTime'],
  messages: ['when'],
};

const isHealth = (value: unknown): value is Health =>
  value === 'green' || value === 'amber' || value === 'red';

/** "Ask AI": opens the Workstation with a new chat about this widget. */
export function AskAiButton({ widgetKey }: { widgetKey: WidgetKey }) {
  const t = useTranslations('widgets');
  return (
    <Button asChild size="sm" variant="outline">
      <Link href={workstationHref({ widgetKey })}>
        <Sparkles aria-hidden className="text-primary" />
        {t('ask')}
      </Link>
    </Button>
  );
}

/** What stands in for a card's numbers and rows while they load. */
function CardLoading() {
  const t = useTranslations('widgets');
  return (
    <div role="status" className="grid animate-pulse gap-3 px-3.5 pb-3">
      <span className="sr-only">{t('loading')}</span>
      <span aria-hidden className="h-7 w-24 rounded-lg bg-muted" />
      <span aria-hidden className="h-4 w-4/5 rounded-md bg-muted" />
      <span aria-hidden className="h-4 w-3/5 rounded-md bg-muted" />
    </div>
  );
}

/**
 * A widget as a compact card: its counts, its top rows, and a way into the expanded view. The card
 * is a white surface that deepens its shadow under the pointer; a row turns pale and shows an arrow
 * when it leads somewhere (P144).
 */
export function WidgetCard({ info, onOpen }: { info: WidgetInfo; onOpen: () => void }) {
  const t = useTranslations('widgets');
  const { name } = useWidgetText(info.key);
  const cellText = useCellText(info.key);
  const widget = useWidget(info.key, { view: 'compact' });
  const data = widget.data;
  const { grouped, groups } = groupRows(data?.rows ?? []);
  const headingId = `widget-${info.key}`;

  return (
    <section
      aria-labelledby={headingId}
      className="group/card flex cursor-pointer flex-col gap-4 rounded-card bg-card p-2.5 pb-3.5 shadow-card transition-shadow duration-300 ease-out-soft hover:shadow-card-hover"
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('a,button')) onOpen();
      }}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 px-3.5 pt-3">
        <h3 id={headingId} className="text-lg leading-tight font-bold">
          {name}
        </h3>
        <div className="flex shrink-0 gap-1">
          <AskAiButton widgetKey={info.key} />
          <Button
            size="sm"
            variant="ghost"
            onClick={onOpen}
            aria-label={t('openWidget', { title: name })}
          >
            {t('open')}
            <ArrowUpRight
              aria-hidden
              className="transition-[translate] duration-300 ease-out-soft group-hover/card:translate-x-0.5 group-hover/card:-translate-y-0.5"
            />
          </Button>
        </div>
      </header>

      <ProblemMessage error={widget.error} />
      {!data && !widget.error && <CardLoading />}
      {data && (
        <div className="grid animate-rise gap-4">
          {data.counts.length > 0 && (
            <div className="px-3.5">
              <CountStats widget={info.key} counts={data.counts} />
            </div>
          )}
          {data.rows.length === 0 ? (
            <p className="mx-1 rounded-[14px] bg-background px-4 py-6 text-center text-sm text-muted-foreground">
              {t(`empty.${info.key}`)}
            </p>
          ) : (
            <div className="grid gap-3">
              {groups.map((group) => (
                <div key={group.key} className="grid gap-1">
                  {grouped && <LineHeading name={group.name} className="px-3.5" />}
                  <ul className="grid gap-0.5">
                    {group.items.map((row) => {
                      const stage = row.cells.stage;
                      const health = row.cells.health;
                      const cells = COMPACT_CELLS[info.key].filter(
                        // A cell with nothing in it is left out, so a row says only what it has.
                        (column) => (row.cells[column] ?? '') !== '',
                      );
                      return (
                        <li
                          key={row.id}
                          className="group/row relative flex items-start gap-3 rounded-[14px] px-3.5 py-2.5 transition-colors duration-200 focus-within:bg-background hover:bg-background"
                        >
                          <div className="grid min-w-0 flex-1 gap-1 text-sm">
                            {row.link ? (
                              // The link covers its whole row, so the row is the thing to click.
                              <Link
                                href={row.link}
                                className="font-semibold outline-none after:absolute after:inset-0 after:rounded-[14px] focus-visible:after:ring-[3px] focus-visible:after:ring-ring/30"
                              >
                                {row.title}
                              </Link>
                            ) : (
                              <span className="font-semibold">{row.title}</span>
                            )}
                            {subtitleOf(row) && (
                              <span className="line-clamp-2 text-[13px] text-muted-foreground">
                                {subtitleOf(row)}
                              </span>
                            )}
                            {(typeof stage === 'number' || isHealth(health)) && (
                              <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-0.5">
                                {typeof stage === 'number' && (
                                  <StageStrip
                                    stage={stage}
                                    health={isHealth(health) ? health : null}
                                  />
                                )}
                                {isHealth(health) && <HealthBadge health={health} />}
                              </span>
                            )}
                            {cells.length > 0 && (
                              <span
                                className={cn(
                                  'flex flex-wrap gap-x-3 text-[13px]',
                                  TONE_META[row.tone],
                                )}
                              >
                                {cells.map((column) => (
                                  <span key={column}>
                                    {t(`columns.${column}` as never)}{' '}
                                    {cellText(column, row.cells[column])}
                                  </span>
                                ))}
                              </span>
                            )}
                          </div>
                          <RowBadges badges={row.badges} />
                          {row.link && (
                            <ArrowRight
                              aria-hidden
                              className="mt-0.5 size-4 shrink-0 -translate-x-1.5 text-primary opacity-0 transition-[opacity,translate] duration-300 ease-out-soft group-focus-within/row:translate-x-0 group-focus-within/row:opacity-100 group-hover/row:translate-x-0 group-hover/row:opacity-100"
                            />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}
          {data.total > data.rows.length && (
            <p className="px-3.5 text-[13px] text-muted-foreground">
              {t('moreRows', { count: data.total - data.rows.length })}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
