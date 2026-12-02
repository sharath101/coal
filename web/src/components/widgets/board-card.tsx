'use client';

import { HealthReason, type WidgetBreakdown, type WidgetRow } from '@coal/shared';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { HealthBadge } from '@/components/health-badge';
import { ProblemMessage } from '@/components/problem-message';
import { useHealthReasonText } from '@/components/project-health';
import { CardLoading, isHealth, type CardProps } from '@/components/widgets/card-rows';
import { CountStats, useWidgetText } from '@/components/widgets/count-stats';
import { panelOf, panelOfCard } from '@/components/widgets/panel-state';
import { TONE_FILL } from '@/components/widgets/widget-parts';
import { Button } from '@/components/ui/button';
import { cardParams, useWidget } from '@/lib/queries';
import { cn } from '@/lib/utils';

/** How many of the rows that need attention a card lists. */
const ATTENTION_ROWS = 3;

const CHIP = {
  green: 'bg-good text-good-foreground',
  amber: 'bg-warning text-warning-foreground',
  red: 'bg-bad text-bad-foreground',
} as const;

/** Why a row is amber or red, from what the API stored with its health; null where it says nothing. */
function reasonOf(row: WidgetRow): HealthReason | null {
  const parsed = HealthReason.safeParse({
    code: row.cells.reason,
    step: row.cells.reasonStep ?? undefined,
    milestone: row.cells.reasonMilestone ?? undefined,
    days: row.cells.reasonDays ?? undefined,
  });
  return parsed.success ? parsed.data : null;
}

/** One group's parts as a bar, said in words for those who can't see it. */
function Bar({ group, label }: { group: WidgetBreakdown[number]; label: (key: string) => string }) {
  return (
    <span
      role="img"
      aria-label={group.parts.map((p) => `${p.value} ${label(p.key)}`).join(', ')}
      className="flex h-2 min-w-16 flex-1 gap-0.5 overflow-hidden rounded-full bg-muted"
    >
      {group.parts
        .filter((p) => p.value > 0)
        .map((p) => (
          <span
            key={p.key}
            style={{ flexGrow: p.value }}
            className={cn('h-full', TONE_FILL[p.tone])}
          />
        ))}
    </span>
  );
}

/**
 * A widget with groups, as a wide card (P147): its numbers, a bar for each group (a product line's
 * projects by health), and the few rows that need attention, each with why. As a `board` it also
 * shows every row of each group as a small chip, so all of it is in view at once; as a `list` it
 * keeps to the bars.
 */
export function BoardCard({ info, card, onOpen }: CardProps) {
  const t = useTranslations('widgets');
  const tHealth = useTranslations('health');
  const { name, count } = useWidgetText(info.key);
  const reasonText = useHealthReasonText();
  const title = card.title ?? name;
  const widget = useWidget(info.key, cardParams(card));
  const data = widget.data;
  const open = () => onOpen(panelOfCard(card));
  const chips = card.size === 'board';
  const rows = data?.rows ?? [];
  const attention = rows
    .filter((r) => r.cells.health === 'amber' || r.cells.health === 'red')
    .slice(0, ATTENTION_ROWS);
  const headingId = `card-${card.id}`;

  return (
    <section
      aria-labelledby={headingId}
      className="surface grid cursor-pointer gap-5 p-5 transition-shadow duration-300 ease-out-soft hover:shadow-card-hover sm:p-6"
      // The card is the thing to press, wherever: a number, a chip or a row inside does its own.
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('a,button')) open();
      }}
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={headingId} className="section-title">
          {title}
        </h2>
        <Button size="sm" variant="ghost" onClick={open} aria-label={t('openWidget', { title })}>
          {t('open')}
          <ArrowUpRight aria-hidden />
        </Button>
      </header>

      <ProblemMessage error={widget.error} />
      {!data && !widget.error && <CardLoading />}
      {data && (
        <div className="grid animate-rise gap-5">
          <CountStats
            widget={info.key}
            counts={data.counts}
            onOpen={(opens) => onOpen(opens ? panelOf(opens) : panelOfCard(card))}
          />

          {(data.breakdown ?? []).length === 0 ? (
            <p className="well px-4 py-6 text-center text-sm text-muted-foreground">
              {t(`empty.${info.key}`)}
            </p>
          ) : (
            <ul className="grid gap-4">
              {(data.breakdown ?? []).map((group) => {
                const total = group.parts.reduce((sum, p) => sum + p.value, 0);
                const ofGroup = rows.filter((r) => r.group?.key === group.key);
                return (
                  <li key={group.key} className="grid gap-2.5">
                    <div className="flex items-center gap-3">
                      <span className="w-24 shrink-0 truncate text-sm font-semibold sm:w-28">
                        {group.name}
                      </span>
                      <Bar group={group} label={count} />
                      <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground">
                        {t('projectCount', { count: total })}
                      </span>
                    </div>
                    {chips && ofGroup.length > 0 && (
                      <ul className="flex flex-wrap gap-1.5">
                        {ofGroup.map((row) => {
                          const health = isHealth(row.cells.health) ? row.cells.health : null;
                          const text = t('chip', {
                            code: String(row.cells.code ?? ''),
                            stage: Number(row.cells.stage ?? 0),
                            // Colour never stands alone: the chip says its health too.
                            health: tHealth(health ?? 'none'),
                          });
                          return (
                            <li key={row.id}>
                              <Link
                                href={row.link ?? '/projects'}
                                title={row.title}
                                className={cn(
                                  'inline-flex h-7 items-center rounded-full px-2.5 text-xs font-semibold whitespace-nowrap transition-[translate,box-shadow] duration-200 ease-out-soft outline-none hover:-translate-y-0.5 hover:shadow-pill focus-visible:ring-[3px] focus-visible:ring-ring/30 active:translate-y-0',
                                  health ? CHIP[health] : 'bg-muted text-muted-foreground',
                                )}
                              >
                                {text}
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {(data.breakdown ?? []).length > 0 && (
            <div className="grid gap-1.5">
              <h3 className="group-label">{t('needsAttention')}</h3>
              {attention.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('allOnTrack')}</p>
              ) : (
                <ul className="-mx-3.5 grid gap-0.5">
                  {attention.map((row) => {
                    const reason = reasonOf(row);
                    return (
                      <li
                        key={row.id}
                        className="group/row relative flex items-start gap-3 rounded-[14px] px-3.5 py-2.5 transition-colors duration-200 focus-within:bg-background hover:bg-background"
                      >
                        <div className="grid min-w-0 flex-1 gap-0.5 text-sm">
                          <Link
                            href={row.link ?? '/projects'}
                            className="font-semibold outline-none after:absolute after:inset-0 after:rounded-[14px] focus-visible:after:ring-[3px] focus-visible:after:ring-ring/30"
                          >
                            {row.title}
                          </Link>
                          {reason && (
                            <span className="text-[13px] text-muted-foreground">
                              {reasonText(reason)}
                            </span>
                          )}
                        </div>
                        {isHealth(row.cells.health) && <HealthBadge health={row.cells.health} />}
                        <ArrowRight
                          aria-hidden
                          className="mt-0.5 size-4 shrink-0 -translate-x-1.5 text-primary opacity-0 transition-[opacity,translate] duration-300 ease-out-soft group-focus-within/row:translate-x-0 group-focus-within/row:opacity-100 group-hover/row:translate-x-0 group-hover/row:opacity-100"
                        />
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
