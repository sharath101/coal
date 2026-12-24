'use client';

import { Telescope } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ProblemMessage } from '@/components/problem-message';
import {
  CertaintyPill,
  Progress,
  SavedTo,
  SaveButton,
  Statements,
  TopPapers,
  usePaperBox,
} from '@/components/research/report';
import { Button } from '@/components/ui/button';
import { useResearchRun } from '@/lib/queries';

/**
 * A research in the chat it was asked in (docs/research.md#how-it-works-for-the-person): what it is
 * doing while it works, then the answer, how sure it is and the three best papers. The rest is one
 * button away.
 */
export function ResearchInChat({
  researchId,
  question,
  onAskAgain,
}: {
  researchId: string;
  question: string;
  /** Puts the question back in the box, with the switch on. */
  onAskAgain?: (question: string) => void;
}) {
  const t = useTranslations('research');
  const run = useResearchRun(researchId);
  const papers = usePaperBox(run.data?.papers ?? []);
  const r = run.data;
  const working = !r || r.status === 'queued' || r.status === 'running';
  return (
    <section className="well grid gap-4 p-4" aria-label={t('heading')}>
      <header className="flex items-start gap-3">
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-info text-primary"
        >
          <Telescope className="size-4" />
        </span>
        <div className="grid min-w-0 gap-0.5">
          <span className="group-label">{t('heading')}</span>
          <h3 className="leading-snug font-semibold">{question}</h3>
        </div>
      </header>
      <ProblemMessage error={run.error} />
      {r && working && <Progress run={r} />}
      {r?.report && (
        <>
          <div className="grid gap-2.5">
            <p className="flex flex-wrap items-center gap-2.5">
              <strong className="text-lg leading-tight font-bold">{r.report.verdict}</strong>
              <CertaintyPill certainty={r.report.certainty} />
            </p>
            <Statements
              items={r.report.answer}
              papers={r.papers}
              onPaper={papers.open}
              className="text-[15px] leading-relaxed"
            />
          </div>
          {r.papers.length > 0 && <TopPapers papers={r.papers} onPaper={papers.open} />}
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild size="sm">
              <Link href={`/research/${r.id}`}>{t('open')}</Link>
            </Button>
            <SaveButton run={r} size="sm" />
          </div>
          <SavedTo run={r} />
        </>
      )}
      {r && !working && !r.report && (
        <div className="grid gap-3 text-sm">
          <p>{r.error ?? t('stoppedNote')}</p>
          {onAskAgain && (
            <div>
              <Button size="sm" variant="outline" onClick={() => onAskAgain(question)}>
                {t('askAgain')}
              </Button>
            </div>
          )}
        </div>
      )}
      {papers.box}
    </section>
  );
}
