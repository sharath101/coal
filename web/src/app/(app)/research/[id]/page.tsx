'use client';

import { ArrowLeft, MessagesSquare } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import {
  CertaintyPill,
  Count,
  OthersButton,
  PaperRows,
  Progress,
  RESEARCH_TONE,
  SavedTo,
  SaveButton,
  SearchedButton,
  Statements,
  usePaperBox,
} from '@/components/research/report';
import { Pill } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { formatDateTime } from '@/lib/format';
import { useResearchRun } from '@/lib/queries';

/**
 * One research report (docs/research.md#what-the-report-looks-like): the answer and how sure it is,
 * what the studies found, the best papers side by side, why they disagree, what it could mean for a
 * product, and what is still open. Private to the person who asked, until they save it to a project.
 */
export default function ResearchReportPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations('research');
  const run = useResearchRun(id);
  const papers = usePaperBox(run.data?.papers ?? []);

  if (run.isPending) return <p className="p-6 text-sm text-muted-foreground">{t('loading')}</p>;
  if (!run.data) {
    return (
      <div className="p-6">
        <ProblemMessage error={run.error} />
      </div>
    );
  }
  const r = run.data;
  const { report } = r;
  const working = r.status === 'queued' || r.status === 'running';
  const part = (title: string, note: string | null, body: ReactNode) => (
    <section className="surface grid content-start gap-3 p-5">
      <div className="grid gap-0.5">
        <h2 className="section-title">{title}</h2>
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </div>
      {body}
    </section>
  );

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-6 px-4 pt-8 pb-16 sm:px-8">
      <Link
        href="/research"
        className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {t('back')}
      </Link>

      <header className="grid gap-3">
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {!report && <Pill tone={RESEARCH_TONE[r.status]}>{t(`status.${r.status}`)}</Pill>}
          {formatDateTime(r.createdAt)}
        </p>
        <h1 className="page-title max-w-4xl">{r.question}</h1>
        <SavedTo run={r} />
      </header>

      {working && (
        <div className="surface p-5">
          <Progress run={r} />
        </div>
      )}
      {!working && !report && (
        <div className="surface grid gap-3 p-5 text-sm leading-relaxed">
          {r.earlierBrief ? (
            <>
              <p className="text-muted-foreground">{t('earlier')}</p>
              <p className="whitespace-pre-wrap">{r.earlierBrief}</p>
            </>
          ) : (
            <p>{r.error ?? t('stoppedNote')}</p>
          )}
        </div>
      )}

      {report && (
        <>
          <section className="surface grid gap-4 p-6">
            <p className="flex flex-wrap items-center gap-3">
              <strong className="text-2xl leading-tight font-bold">{report.verdict}</strong>
              <CertaintyPill certainty={report.certainty} />
            </p>
            <Statements
              items={report.answer}
              papers={r.papers}
              onPaper={papers.open}
              className="max-w-3xl text-base leading-relaxed"
            />
            {report.certaintyWhy && (
              <div className="well grid max-w-3xl gap-1 p-4 text-sm leading-relaxed">
                <h2 className="group-label">{t('howSure')}</h2>
                <p>{report.certaintyWhy}</p>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <SaveButton run={r} />
              {r.chatId && (
                <Button asChild variant="outline">
                  <Link href={`/workstation?chat=${r.chatId}`}>
                    <MessagesSquare aria-hidden />
                    {t('askMore')}
                  </Link>
                </Button>
              )}
              <SearchedButton run={r} />
            </div>
          </section>

          {report.tally && <Count tally={report.tally} />}

          {r.papers.length > 0 && (
            <section className="grid gap-3">
              <h2 className="section-title">{t('bestPapers')}</h2>
              <PaperRows papers={r.papers} onPaper={papers.open} />
              <div className="flex flex-wrap items-center gap-3">
                <OthersButton run={r} />
              </div>
              {report.retracted.length > 0 && (
                <p className="text-sm text-muted-foreground">
                  {t('retracted', {
                    count: report.retracted.length,
                    titles: report.retracted
                      .map((p) => `${p.title}${p.year ? ` (${p.year})` : ''}`)
                      .join('; '),
                  })}
                </p>
              )}
            </section>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            {report.disagreement.length > 0 &&
              part(
                t('disagreement'),
                null,
                <Statements
                  items={report.disagreement}
                  papers={r.papers}
                  onPaper={papers.open}
                  className="text-sm leading-relaxed"
                />,
              )}
            {report.product.length > 0 &&
              part(
                t('product'),
                t('productNote'),
                <Statements
                  items={report.product}
                  papers={r.papers}
                  onPaper={papers.open}
                  bullets
                  className="text-sm leading-relaxed"
                />,
              )}
            {report.unsettled.length > 0 &&
              part(
                t('unsettled'),
                null,
                <Statements
                  items={report.unsettled}
                  papers={r.papers}
                  onPaper={papers.open}
                  bullets
                  className="text-sm leading-relaxed"
                />,
              )}
          </div>
          <p className="text-sm text-muted-foreground">
            {r.papers.length > 0 && <>{t('checked', { count: report.takenOut })} </>}
            {t('note')}
          </p>
        </>
      )}
      {papers.box}
    </div>
  );
}
