'use client';

import type { BridgeProgress } from '@coal/shared';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

/** What SolidWorks is doing, and how far it is with that. */
export function useDoing() {
  const t = useTranslations('panel.doing');
  return (at: BridgeProgress) => t(at.doing, { n: Math.min(at.done + 1, at.of), of: at.of });
}

/** What is being done and how far it is, or only that it goes on, where nobody can say how far. */
export function Working({
  text,
  at,
}: {
  text: string;
  at?: { done: number; of: number } | null | undefined;
}) {
  const share = at && at.of > 0 ? Math.min(1, at.done / at.of) : null;
  return (
    <div className="grid gap-2" role="status">
      <p className="flex items-center gap-2 text-sm font-medium">
        <Loader2 className="size-4 shrink-0 animate-spin text-primary" aria-hidden />
        {text}
      </p>
      <span className="relative block h-1.5 overflow-hidden rounded-full bg-muted">
        <span
          className={cn(
            'absolute inset-y-0 left-0 rounded-full bg-primary',
            share === null ? 'w-1/2 animate-slide' : 'transition-[width] duration-300',
          )}
          style={share === null ? undefined : { width: `${share * 100}%` }}
        />
      </span>
    </div>
  );
}
