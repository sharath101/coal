'use client';

import type { WidgetRow } from '@coal/shared';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { HealthBadge, type Health } from '@/components/health-badge';
import { LineHeading } from '@/components/line-heading';
import { useCellText } from '@/components/widgets/cells';
import { groupRows, subtitleOf } from '@/components/widgets/group-rows';
import type { PanelState } from '@/components/widgets/panel-state';
import { RowBadges, StageStrip, TONE_META } from '@/components/widgets/widget-parts';
import type { PlacedCard, WidgetInfo } from '@/lib/queries';
import { cn } from '@/lib/utils';

/** What every card of the Dashboard is given: its widget, how it is placed, and how to open a panel. */
export interface CardProps {
  info: WidgetInfo;
  card: PlacedCard;
  onOpen: (state: PanelState) => void;
}

export const isHealth = (value: unknown): value is Health =>
  value === 'green' || value === 'amber' || value === 'red';

/** What stands in for a card's numbers and rows while they load. */
export function CardLoading() {
  const t = useTranslations('widgets');
  return (
    <div role="status" className="grid animate-pulse gap-3">
      <span className="sr-only">{t('loading')}</span>
      <span aria-hidden className="h-7 w-24 rounded-lg bg-muted" />
      <span aria-hidden className="h-4 w-4/5 rounded-md bg-muted" />
      <span aria-hidden className="h-4 w-3/5 rounded-md bg-muted" />
    </div>
  );
}

/**
 * The rows of a card, under their product lines where they have one. A row turns pale and shows an
 * arrow when it leads somewhere, and the link covers the whole row. `lead` puts something before a
 * row's words, such as what kind of work it is.
 */
export function CardRows({
  info,
  rows,
  lead,
}: {
  info: WidgetInfo;
  rows: WidgetRow[];
  lead?: (row: WidgetRow) => ReactNode;
}) {
  const t = useTranslations('widgets');
  const cellText = useCellText(info.key);
  const { grouped, groups } = groupRows(rows);
  return (
    <div className="grid gap-3">
      {groups.map((group) => (
        <div key={group.key} className="grid gap-1">
          {grouped && <LineHeading name={group.name} className="px-3.5" />}
          <ul className="grid gap-0.5">
            {group.items.map((row) => {
              const stage = row.cells.stage;
              const health = row.cells.health;
              const cells = info.compactCells.filter(
                // A cell with nothing in it is left out, so a row says only what it has.
                (column) => (row.cells[column] ?? '') !== '',
              );
              return (
                <li
                  key={row.id}
                  className="group/row relative flex items-start gap-3 rounded-[14px] px-3.5 py-2.5 transition-colors duration-200 focus-within:bg-background hover:bg-background"
                >
                  {lead?.(row)}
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
                          <StageStrip stage={stage} health={isHealth(health) ? health : null} />
                        )}
                        {isHealth(health) && <HealthBadge health={health} />}
                      </span>
                    )}
                    {cells.length > 0 && (
                      <span
                        className={cn('flex flex-wrap gap-x-3 text-[13px]', TONE_META[row.tone])}
                      >
                        {cells.map((column) => (
                          <span key={column}>
                            {t(`columns.${column}` as never)} {cellText(column, row.cells[column])}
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
  );
}
