'use client';

import type { DesignSummary } from '@coal/shared';
import { useTranslations } from 'next-intl';
import { formatTime } from '@/lib/format';

/** Designs to open, the one worked on last first: its name, what was proposed last, its newest version. */
export function DesignRows({
  items,
  onOpen,
}: {
  items: DesignSummary[];
  onOpen: (id: string) => void;
}) {
  const t = useTranslations('panel');
  return (
    <ul className="grid gap-2.5">
      {items.map((d) => (
        <li key={d.id}>
          <button
            type="button"
            className="surface-link grid w-full cursor-pointer gap-0.5 p-4 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30"
            onClick={() => onOpen(d.id)}
          >
            <span className="truncate font-semibold">{d.name}</span>
            {d.latest && d.latest !== d.name && (
              <span className="truncate text-sm">{d.latest}</span>
            )}
            <span className="text-xs text-muted-foreground">
              {d.version ? t('saved', { n: d.version }) : t('notSaved')}
              {' · '}
              {formatTime(d.updatedAt)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
