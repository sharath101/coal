'use client';

import type { WidgetData, WidgetKey } from '@coal/shared';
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
 * value (nothing to measure yet) is a dash.
 */
export function CountStats({
  widget,
  counts,
  size = 'md',
}: {
  widget: WidgetKey;
  counts: WidgetData['counts'];
  size?: 'sm' | 'md';
}) {
  const t = useTranslations('widgets');
  const { count } = useWidgetText(widget);
  const percent = widget === 'how-its-going';
  return (
    <dl className="flex flex-wrap gap-x-7 gap-y-3">
      {counts.map((c) => (
        <div key={c.key} className="flex flex-col-reverse gap-1">
          <dt className="text-[13px] leading-tight text-muted-foreground">{count(c.key)}</dt>
          <dd
            className={cn(
              'font-heading text-[28px] leading-none font-bold tracking-tight transition-colors duration-300',
              size === 'sm' && 'text-[22px]',
              TONE_NUMBER[c.tone],
            )}
          >
            {c.value === null ? t('noValue') : percent ? t('percent', { value: c.value }) : c.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
