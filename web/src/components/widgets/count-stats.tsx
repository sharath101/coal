'use client';

import type { WidgetData, WidgetKey, WidgetOpens } from '@coal/shared';
import { useTranslations } from 'next-intl';
import { TONE_NUMBER } from '@/components/widgets/widget-parts';
import { cn } from '@/lib/utils';

/** Names and labels of a widget, in words. Falls back to the API's own where a label is missing. */
export function useWidgetText(key: WidgetKey) {
  const t = useTranslations('widgets');
  return {
    name: t(`names.${key}`),
    count: (countKey: string) =>
      t.has(`counts.${key}.${countKey}` as never)
        ? t(`counts.${key}.${countKey}` as never)
        : countKey,
  };
}

/**
 * The headline numbers of a widget: each a large number over its label, coloured by tone. A null
 * value (nothing to measure yet) is a dash. With `onOpen`, each number is pressed to open the
 * panel it leads to (`opens`; null is the widget's own). Inside a panel (`ownPanel` false) a
 * number with nowhere else to lead is plain: its list is already on screen.
 */
export function CountStats({
  widget,
  counts,
  size = 'md',
  percent = false,
  onOpen,
  ownPanel = true,
}: {
  widget: WidgetKey;
  counts: WidgetData['counts'];
  size?: 'sm' | 'md';
  percent?: boolean;
  onOpen?: (opens: WidgetOpens | null) => void;
  ownPanel?: boolean;
}) {
  const t = useTranslations('widgets');
  const { count } = useWidgetText(widget);
  return (
    <ul className="flex flex-wrap gap-x-7 gap-y-3">
      {counts.map((c) => {
        const stat = (
          <>
            <span
              className={cn(
                'font-heading text-[28px] leading-none font-bold tracking-tight transition-colors duration-300',
                size === 'sm' && 'text-[22px]',
                TONE_NUMBER[c.tone],
              )}
            >
              {c.value === null
                ? t('noValue')
                : percent
                  ? t('percent', { value: c.value })
                  : c.value}
            </span>
            <span className="text-[13px] leading-tight text-muted-foreground">{count(c.key)}</span>
          </>
        );
        return (
          <li key={c.key}>
            {onOpen && (ownPanel || c.opens) ? (
              <button
                type="button"
                onClick={() => onOpen(c.opens)}
                className="-m-2 flex flex-col gap-1 rounded-xl p-2 text-left transition-colors duration-200 outline-none hover:bg-background focus-visible:ring-[3px] focus-visible:ring-ring/30 active:bg-muted"
              >
                {stat}
              </button>
            ) : (
              <span className="flex flex-col gap-1">{stat}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
