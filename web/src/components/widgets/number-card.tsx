'use client';

import { isNarrowed } from '@coal/shared';
import { ArrowUpRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ProblemMessage } from '@/components/problem-message';
import { CardLoading, type CardProps } from '@/components/widgets/card-rows';
import { useCellText } from '@/components/widgets/cells';
import { CountStats, useWidgetText } from '@/components/widgets/count-stats';
import { subtitleOf } from '@/components/widgets/group-rows';
import { panelOf, panelOfCard } from '@/components/widgets/panel-state';
import { TONE_META, TONE_NUMBER } from '@/components/widgets/widget-parts';
import { cardParams, useWidget } from '@/lib/queries';
import { cn } from '@/lib/utils';

/**
 * A widget as a small card: its numbers and one line, the row that matters most. Pressing the
 * card anywhere opens the panel, and pressing a number opens it where that number stands. A card
 * that shows only part of its widget (a line, a tab) has one number, how many rows that part has,
 * so the number always fits the card's name.
 */
export function NumberCard({ info, card, onOpen }: CardProps) {
  const t = useTranslations('widgets');
  const { name } = useWidgetText(info.key);
  const cellText = useCellText(info.key);
  const title = card.title ?? name;
  const widget = useWidget(info.key, cardParams(card));
  const data = widget.data;
  const row = data?.rows[0];
  const narrowed = isNarrowed(card);
  const open = () => onOpen(panelOfCard(card));
  const headingId = `card-${card.id}`;
  const cells = row ? info.compactCells.filter((column) => (row.cells[column] ?? '') !== '') : [];

  return (
    <section
      aria-labelledby={headingId}
      className="surface-link group/card grid h-full cursor-pointer content-start gap-3.5 p-5 focus-within:ring-[3px] focus-within:ring-ring/30"
      // The card is the thing to press, wherever: only a number or a link inside does its own.
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('a,button')) open();
      }}
    >
      <h3
        id={headingId}
        className="flex items-start justify-between gap-2 text-base leading-tight font-bold"
      >
        <button
          type="button"
          onClick={open}
          aria-label={t('openWidget', { title })}
          className="text-left outline-none"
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
                onOpen={(opens) => onOpen(opens ? panelOf(opens) : panelOfCard(card))}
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
