'use client';

import { BANDS, type CardSize } from '@coal/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { BoardCard } from '@/components/widgets/board-card';
import type { CardProps } from '@/components/widgets/card-rows';
import { MyWork } from '@/components/widgets/my-work';
import { NumberCard } from '@/components/widgets/number-card';
import { panelHref, readPanel, type PanelState } from '@/components/widgets/panel-state';
import { WidgetCard } from '@/components/widgets/widget-card';
import { WidgetPanel } from '@/components/widgets/widget-panel';
import { useWidgetLayout } from '@/lib/queries';
import { cn } from '@/lib/utils';

/**
 * How much of a row a card takes: a board fills it, and the others grow to share it, so one card
 * alone fills the row, a list and a number sit side by side, and numbers go three or four across.
 */
const ROOM: Record<CardSize, string> = {
  board: 'basis-full',
  list: 'grow basis-[26rem]',
  number: 'grow basis-[15rem]',
};

/** The card that draws a widget at a size. Only My work has a card of its own. */
function DashboardCard(props: CardProps) {
  if (props.info.pinned) return <MyWork {...props} />;
  if (props.card.size === 'number') return <NumberCard {...props} />;
  // A widget that can be a board has groups to draw at any size but the smallest.
  if (props.info.sizes.includes('board')) return <BoardCard {...props} />;
  return <WidgetCard {...props} />;
}

/**
 * My Dashboard's cards (P147), in three bands: the work that waits for me, what I oversee, and a
 * quiet row of what is coming and how it is going. The open panel is part of the URL
 * (`?w=my-tasks&tab=done&due=overdue`), so it can be linked to, Back closes it, and so does Esc.
 */
export function DashboardWidgets() {
  const t = useTranslations('dashboard');
  const router = useRouter();
  const params = useSearchParams();
  const layout = useWidgetLayout();
  // Whether the panel was opened from this page, so closing can go Back instead of adding history.
  const openedHere = useRef(false);

  if (layout.error) return <ProblemMessage error={layout.error} />;
  if (!layout.data) return null;
  const { cards, widgets } = layout.data;
  if (cards.length === 0) return <p className="empty-note">{t('empty')}</p>;
  const infoOf = (key: string) => widgets.find((w) => w.key === key);
  // Any widget I may open has a panel, on my page or not, except My work, which is only a card.
  const panel = readPanel(
    params,
    widgets.filter((w) => !w.pinned).map((w) => w.key),
  );
  const panelInfo = panel ? infoOf(panel.key) : undefined;

  const open = (state: PanelState) => {
    openedHere.current = true;
    router.push(panelHref(state), { scroll: false });
  };
  const change = (next: PanelState) => router.replace(panelHref(next), { scroll: false });
  const close = () => {
    if (openedHere.current) {
      openedHere.current = false;
      router.back();
    } else {
      router.replace('/dashboard', { scroll: false });
    }
  };

  return (
    <>
      {BANDS.map((band) => {
        const placed = cards.flatMap((card) => {
          const info = infoOf(card.widget);
          return info && info.band === band ? [{ card, info }] : [];
        });
        if (placed.length === 0) return null;
        return (
          <section
            key={band}
            aria-label={t(`band.${band}`)}
            className={cn(
              'flex flex-wrap gap-5',
              band === 'more' ? 'items-stretch' : 'items-start',
            )}
          >
            {placed.map(({ card, info }) => (
              <div
                key={card.id}
                className={cn('min-w-0', info.pinned ? 'basis-full' : ROOM[card.size])}
              >
                <DashboardCard info={info} card={card} onOpen={open} />
              </div>
            ))}
          </section>
        );
      })}
      {panel && panelInfo && (
        <WidgetPanel info={panelInfo} state={panel} onChange={change} onClose={close} />
      )}
    </>
  );
}
