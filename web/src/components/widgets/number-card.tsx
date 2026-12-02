'use client';

import { ArrowUpRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ProblemMessage } from '@/components/problem-message';
import { CardLoading, type CardProps } from '@/components/widgets/card-rows';
import { useCellText } from '@/components/widgets/cells';
import { CountStats, useWidgetText } from '@/components/widgets/count-stats';
import { subtitleOf } from '@/components/widgets/group-rows';
import { panelOfCard } from '@/components/widgets/panel-state';
import { TONE_META, TONE_NUMBER } from '@/components/widgets/widget-parts';
import { cardParams, useWidget } from '@/lib/queries';
import { cn } from '@/lib/utils';

/**
 * A widget as a small card: its numbers and one line, the row that matters most. The whole card
 * is pressed to open the panel. A card that shows only part of its widget (a line, a tab) has one
 * number, how many rows that part has, so the number always fits the card's name.
 */
export function NumberCard({ info, card, onOpen }: CardProps) {
  const t = useTranslations('widgets');
  const { name } = useWidgetText(info.key);
  const cellText = useCellText(info.key);
  const title = card.title ?? name;
  const widget = useWidget(info.key, cardParams(card));
  const data = widget.data;
  const row = data?.rows[0];
  const narrowed = card.tab !== undefined || Object.keys(card.filters ?? {}).length > 0;
  const cells = row ? info.compactCells.filter((column) => (row.cells[column] ?? '') !== '') : [];

  return (
    <section className="surface-link group/card relative grid h-full content-start gap-3.5 p-5 focus-within:ring-[3px] focus-within:ring-ring/30">
      <h3 className="flex items-start justify-between gap-2 text-base leading-tight font-bold">
        {/* The button covers the whole card, so the card is the thing to press. */}
        <button
          type="button"
          onClick={() => onOpen(panelOfCard(card))}
          aria-label={t('openWidget', { title })}
          className="text-left outline-none after:absolute after:inset-0 after:rounded-2xl"
        >
          {title}
        </button>
        <ArrowUpRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-[translate,color] duration-300 ease-out-soft group-hover/card:translate-x-0.5 group-hover/card:-translate-y-0.5 group-hover/card:text-primary"
        />
      </h3>

      <ProblemMessage error={widget.error} />
      {!data && !widget.error && <CardLoading />}
      {data && (
        <div className="grid animate-rise gap-3">
          {narrowed ? (
            <p
              className={cn(
                'font-heading text-[28px] leading-none font-bold tracking-tight',
                TONE_NUMBER[data.total > 0 ? (row?.tone ?? 'neutral') : 'neutral'],
              )}
            >
              {data.total}
            </p>
          ) : (
            data.counts.length > 0 && (
              <CountStats
                widget={info.key}
                counts={data.counts}
                size="sm"
                percent={info.unit === 'percent'}
              />
            )
          )}
          {row ? (
            <p className="grid gap-0.5 text-[13px]">
              <span className="truncate font-medium">{row.title}</span>
              <span className={cn('flex flex-wrap gap-x-3', TONE_META[row.tone])}>
                {subtitleOf(row) && <span className="truncate">{subtitleOf(row)}</span>}
                {cells.map((column) => (
                  <span key={column}>
                    {t(`columns.${column}` as never)} {cellText(column, row.cells[column])}
                  </span>
                ))}
              </span>
            </p>
          ) : (
            <p className="text-[13px] text-muted-foreground">{t(`empty.${info.key}`)}</p>
          )}
        </div>
      )}
    </section>
  );
}
