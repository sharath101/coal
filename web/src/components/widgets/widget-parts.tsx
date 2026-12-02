'use client';

import type { Tone, WidgetRow } from '@coal/shared';
import { useTranslations } from 'next-intl';
import type { Health } from '@/components/health-badge';
import { Pill } from '@/components/status-badge';
import { cn } from '@/lib/utils';

/** The colour of a headline number: red when something is late, amber when it is close. */
export const TONE_NUMBER: Record<Tone, string> = {
  neutral: 'text-foreground',
  good: 'text-good-foreground',
  warning: 'text-warning-foreground',
  danger: 'text-bad-foreground',
};

/** The colour of the line under a row's title (its date, who it waits on): quiet unless it is late or close. */
export const TONE_META: Record<Tone, string> = {
  neutral: 'text-muted-foreground',
  good: 'text-muted-foreground',
  warning: 'font-medium text-warning-foreground',
  danger: 'font-medium text-bad-foreground',
};

/** The fill of one part of a bar, by tone. */
export const TONE_FILL: Record<Tone, string> = {
  neutral: 'bg-border',
  good: 'bg-emerald-600',
  warning: 'bg-amber-500',
  danger: 'bg-red-600',
};

const TONE_PILL = { neutral: 'neutral', good: 'good', warning: 'waiting', danger: 'bad' } as const;

export function RowBadges({ badges }: { badges: WidgetRow['badges'] }) {
  if (badges.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {badges.map((b) => (
        <Pill key={b.label} tone={TONE_PILL[b.tone]}>
          {b.label}
        </Pill>
      ))}
    </span>
  );
}

const STAGE_NOW = { green: 'bg-emerald-600', amber: 'bg-amber-500', red: 'bg-red-600' } as const;

/**
 * The six stages of the route as a strip: the ones behind are dark, the current one takes the
 * colour of the project's health (the accent where no health is given), the rest are pale.
 */
export function StageStrip({ stage, health }: { stage: number; health?: Health | null }) {
  const t = useTranslations('widgets');
  return (
    <span role="img" aria-label={t('stageOf', { stage })} className="inline-flex gap-1">
      {[1, 2, 3, 4, 5, 6].map((n) => (
        <span
          key={n}
          className={cn(
            'h-1.5 w-5 rounded-full',
            n < stage && 'bg-foreground',
            n === stage && (health ? STAGE_NOW[health] : 'bg-primary'),
            n > stage && 'bg-border',
          )}
        />
      ))}
    </span>
  );
}
