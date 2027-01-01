'use client';

import { needsConfirming, type DesignSize, type Typed } from '@coal/shared';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/** One size: its number to change, where it comes from, and a mark while nobody stands behind it. */
export function SizeTable({
  sizes,
  cores = [],
  typed = {},
  noNumbers = [],
  isLocked = false,
  onChange,
}: {
  sizes: DesignSize[];
  /** The names of those that are the core of a thread. */
  cores?: string[];
  /** What the person typed over them, by name. */
  typed?: Typed;
  /** The names of those that they typed something over that is no number. */
  noNumbers?: readonly string[];
  /** COAL is making the part from them: one that is typed now would be in no part, and nobody would know. */
  isLocked?: boolean;
  /** Left out, the numbers are only shown. */
  onChange?: (name: string, words: string) => void;
}) {
  const t = useTranslations('panel.sizes');
  return (
    <ul className="grid grid-cols-1 gap-1.5">
      {sizes.map((s) => {
        const shown = s.value === null ? '' : String(s.value);
        const words = typed[s.name]?.words;
        return (
          <li key={s.name} className="well flex items-center gap-3 p-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium wrap-anywhere">{s.name}</p>
              <p className="text-xs text-muted-foreground" title={s.from}>
                {s.value === null ? t('missing') : t(`source.${s.source}`)}
                {s.from && s.source !== 'given' && ` · ${s.from}`}
              </p>
              {needsConfirming(s) && (
                <p className="text-xs font-semibold text-warning-foreground">
                  {t(cores.includes(s.name) ? 'coreToConfirm' : 'toConfirm')}
                </p>
              )}
            </div>
            {onChange ? (
              <Input
                aria-label={s.name}
                aria-invalid={noNumbers.includes(s.name)}
                inputMode="decimal"
                disabled={isLocked}
                className={cn(
                  'h-9 w-20 text-right',
                  words !== undefined && words !== shown && 'border-ring',
                )}
                value={words ?? shown}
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
