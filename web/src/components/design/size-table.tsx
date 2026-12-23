'use client';

import { needsConfirming, type DesignSize } from '@coal/shared';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/** One size: its number to change, where it comes from, and a mark while nobody stands behind it. */
export function SizeTable({
  sizes,
  values,
  onChange,
}: {
  sizes: DesignSize[];
  /** What the person typed, by name. Left out, the numbers are only shown. */
  values?: Record<string, string>;
  onChange?: (name: string, value: string) => void;
}) {
  const t = useTranslations('panel.sizes');
  return (
    <ul className="grid gap-1.5">
      {sizes.map((s) => {
        const shown = s.value === null ? '' : String(s.value);
        const typed = values?.[s.name];
        return (
          <li key={s.name} className="well flex items-center gap-3 p-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{s.name}</p>
              <p className="text-xs text-muted-foreground" title={s.from}>
                {s.value === null ? t('missing') : t(`source.${s.source}`)}
                {s.from && s.source !== 'given' && ` · ${s.from}`}
              </p>
              {needsConfirming(s) && (
                <p className="text-xs font-semibold text-warning-foreground">{t('toConfirm')}</p>
              )}
            </div>
            {onChange ? (
              <Input
                aria-label={s.name}
                inputMode="decimal"
                className={cn(
                  'h-9 w-20 text-right',
                  typed !== undefined && typed !== shown && 'border-ring',
                )}
                value={typed ?? shown}
                onChange={(event) => onChange(s.name, event.target.value)}
              />
            ) : (
              <span className="text-sm font-semibold">{shown || t('unknown')}</span>
            )}
            <span className="w-7 text-xs text-muted-foreground">{t(`unit.${s.unit}`)}</span>
          </li>
        );
      })}
    </ul>
  );
}
