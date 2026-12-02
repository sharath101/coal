'use client';

import { stepLabel } from '@coal/shared';
import { BookMarked, MessagesSquare } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ProblemMessage } from '@/components/problem-message';
import { RESEARCH_TONE } from '@/components/research/research-card';
import { Pill } from '@/components/status-badge';
import { formatDateTime } from '@/lib/format';
import { useResearchRuns } from '@/lib/queries';

/**
 * My research runs (docs/workstation-and-ai.md#researching-what-already-exists). Research starts
 * in the Workstation, where the assistant prepares a card with the search words.
 */
export default function ResearchPage() {
  const t = useTranslations('research');
  const runs = useResearchRuns();
  const items = runs.data ?? [];

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6 px-4 pt-8 pb-16 sm:px-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="page-title">{t('title')}</h1>
          <p className="mt-1.5 max-w-2xl text-[15px] text-muted-foreground">{t('intro')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/workstation"
            className="inline-flex h-9 items-center gap-2 rounded-[10px] bg-card px-3 text-[13px] font-semibold shadow-[0_0_0_1px_rgb(14_26_43/0.1)] transition-[background-color,box-shadow,scale] duration-150 outline-none hover:bg-muted hover:shadow-[0_0_0_1px_rgb(14_26_43/0.16),0_2px_6px_-2px_rgb(14_26_43/0.12)] focus-visible:ring-[3px] focus-visible:ring-ring/30 active:scale-[0.97]"
          >
            <MessagesSquare className="size-4" aria-hidden />
            {t('askInWorkstation')}
          </Link>
          <Link
            href="/research/sources"
            className="inline-flex h-9 items-center gap-2 rounded-[10px] bg-card px-3 text-[13px] font-semibold shadow-[0_0_0_1px_rgb(14_26_43/0.1)] transition-[background-color,box-shadow,scale] duration-150 outline-none hover:bg-muted hover:shadow-[0_0_0_1px_rgb(14_26_43/0.16),0_2px_6px_-2px_rgb(14_26_43/0.12)] focus-visible:ring-[3px] focus-visible:ring-ring/30 active:scale-[0.97]"
          >
            <BookMarked className="size-4" aria-hidden />
            {t('library')}
          </Link>
        </div>
      </div>

      <ProblemMessage error={runs.error} />
      {runs.isPending && <p className="text-sm text-muted-foreground">{t('loading')}</p>}
      {runs.isSuccess && items.length === 0 && <p className="empty-note">{t('none')}</p>}
      <ul className="grid gap-3">
        {items.map((run) => (
          <li key={run.id}>
            <Link href={`/research/${run.id}`} className="surface-link grid gap-1.5 p-5 text-sm">
              <span className="flex flex-wrap items-center gap-2">
                <Pill tone={RESEARCH_TONE[run.status]}>{t(`status.${run.status}`)}</Pill>
                <span className="text-xs text-muted-foreground">
                  {formatDateTime(run.createdAt)} · {t('results', { count: run.resultCount })}
                </span>
              </span>
              <span className="text-[15px] font-semibold">{run.question}</span>
              <span className="text-xs text-muted-foreground">
                {run.terms.join(' · ')}
                {run.project
                  ? ` · ${run.project.code}${run.stepKey ? `, ${stepLabel(run.stepKey)}` : ''}`
                  : ''}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
