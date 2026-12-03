'use client';

import type { MeasurePeriod } from '@coal/shared';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { teamHref } from '@/components/team/period';

/**
 * The way back up: My team, then each manager down to the person on the page. Nothing is drawn
 * on someone's own record, which has nowhere above it to go.
 */
export function TeamCrumbs({
  chain,
  meId,
  period,
}: {
  chain: { id: string; name: string }[];
  meId: string;
  period: MeasurePeriod;
}) {
  const t = useTranslations('team');
  // I am the first of the line: "My team" stands for me.
  const below = chain.filter((p) => p.id !== meId);
  if (chain[0]?.id !== meId || below.length === 0) return null;
  const link =
    'rounded-md px-1 py-0.5 text-muted-foreground transition-colors duration-200 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30';
  return (
    <nav aria-label={t('crumbs')} className="print:hidden">
      <ol className="flex flex-wrap items-center gap-1 text-sm">
        <li>
          <Link href={teamHref('/team', period)} className={link}>
            {t('back')}
          </Link>
        </li>
        {below.map((p, index) => (
          <li key={p.id} className="flex items-center gap-1">
            <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
            {index === below.length - 1 ? (
              <span aria-current="page" className="px-1 font-medium">
                {p.name}
              </span>
            ) : (
              <Link href={teamHref(`/team/${p.id}`, period)} className={link}>
                {p.name}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
