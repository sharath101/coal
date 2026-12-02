'use client';

import { isNarrowed } from '@coal/shared';
import { ArrowUpRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ProblemMessage } from '@/components/problem-message';
import { CardLoading, CardRows, type CardProps } from '@/components/widgets/card-rows';
import { CountStats, useWidgetText } from '@/components/widgets/count-stats';
import { panelOf, panelOfCard } from '@/components/widgets/panel-state';
import { Button } from '@/components/ui/button';
import { cardParams, useWidget } from '@/lib/queries';

/**
 * A widget as a card with a list: its numbers, its top rows, and a way into the panel. The card is
 * a white surface that deepens its shadow under the pointer; pressing a number opens the panel
 * where that number stands, and a row leads to the thing it names (P144, P147).
 */
export function WidgetCard({ info, card, onOpen }: CardProps) {
  const t = useTranslations('widgets');
  const { name } = useWidgetText(info.key);
  const title = card.title ?? name;
  const widget = useWidget(info.key, cardParams(card));
  const data = widget.data;
  const open = () => onOpen(panelOfCard(card));
  const headingId = `card-${card.id}`;

  return (
    <section
      aria-labelledby={headingId}
      className="group/card flex cursor-pointer flex-col gap-4 rounded-card bg-card p-2.5 pb-3.5 shadow-card transition-shadow duration-300 ease-out-soft hover:shadow-card-hover"
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('a,button')) open();
      }}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 px-3.5 pt-3">
        <h3 id={headingId} className="text-lg leading-tight font-bold">
          {title}
        </h3>
        <Button size="sm" variant="ghost" onClick={open} aria-label={t('openWidget', { title })}>
          {t('open')}
          <ArrowUpRight
            aria-hidden
            className="transition-[translate] duration-300 ease-out-soft group-hover/card:translate-x-0.5 group-hover/card:-translate-y-0.5"
          />
        </Button>
      </header>

      <ProblemMessage error={widget.error} />
      {!data && !widget.error && (
        <div className="px-3.5 pb-3">
          <CardLoading />
        </div>
      )}
      {data && (
        <div className="grid animate-rise gap-4">
          {isNarrowed(card) ? (
            // A card that shows part of its widget has one number: how much that part holds.
            <p className="px-3.5 font-heading text-[28px] leading-none font-bold tracking-tight">
              {data.total}
            </p>
          ) : (
            data.counts.length > 0 && (
              <div className="px-3.5">
                <CountStats
                  widget={info.key}
                  counts={data.counts}
                  percent={info.unit === 'percent'}
                  onOpen={(opens) => onOpen(opens ? panelOf(opens) : panelOfCard(card))}
                />
              </div>
            )
          )}
          {data.rows.length === 0 ? (
            <p className="well mx-1 px-4 py-6 text-center text-sm text-muted-foreground">
              {t(`empty.${info.key}`)}
            </p>
          ) : (
            <CardRows info={info} rows={data.rows} />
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
