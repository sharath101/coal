'use client';

import {
  saveResearch,
  stopResearch,
  type Certainty,
  type ResearchPaper,
  type ResearchReport,
  type ResearchRun,
  type ResearchStatement,
} from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, FolderPlus, Loader2, SearchCheck } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useId, useState, type ReactNode } from 'react';
import { WebLink } from '@/components/chat/web-lookup';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Pill } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { selectClass } from '@/components/ui/select-class';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { queryKeys, useProjectOptions } from '@/lib/queries';
import { cn } from '@/lib/utils';

/**
 * The pieces a research report is shown with (docs/research.md#what-the-report-looks-like), in the
 * chat and on its own page. The answer comes first; everything behind it opens in a box.
 */

const CERTAINTY_TONE = {
  strong: 'good',
  fair: 'active',
  mixed: 'waiting',
  weak: 'neutral',
  none: 'neutral',
} as const satisfies Record<Certainty, string>;

export const RESEARCH_TONE = {
  queued: 'active',
  running: 'active',
  done: 'good',
  failed: 'bad',
  stopped: 'neutral',
} as const;

export function CertaintyPill({ certainty }: { certainty: Certainty }) {
  const t = useTranslations('research.certainty');
  return <Pill tone={CERTAINTY_TONE[certainty]}>{t(certainty)}</Pill>;
}

const nameOf = (p: Pick<ResearchPaper, 'lead' | 'year'>) =>
  [p.lead, p.year].filter(Boolean).join(' ');

/** A box over the page, with its close button where the reading ends. */
function ReadingBox({
  title,
  text,
  onClose,
  children,
}: {
  title: string;
  text: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useTranslations('research');
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <div className="grid gap-1.5">
          <DialogTitle className="text-xl leading-snug font-bold">{title}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">{text}</DialogDescription>
        </div>
        {children}
        <div>
          <Button variant="outline" onClick={onClose}>
            {t('close')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PaperBox({ paper, onClose }: { paper: ResearchPaper; onClose: () => void }) {
  const t = useTranslations('research.box');
  const tStudy = useTranslations('research.study');
  const { notes } = paper;
  const parts = (
    ['finding', 'did', 'measured', 'implants', 'where', 'limits', 'paidBy'] as const
  ).filter((key) => notes[key]);
  return (
    <ReadingBox
      title={paper.title}
      text={[paper.authors, paper.journal, paper.year].filter(Boolean).join(' · ')}
      onClose={onClose}
    >
      <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <Pill tone="active">{tStudy(paper.study)}</Pill>
        {t(paper.readInFull ? 'readInFull' : 'readSummary')} {t('cited', { count: paper.citedBy })}
      </p>
      <dl className="well grid gap-4 p-4 text-sm leading-relaxed">
        {parts.map((key) => (
          <div key={key} className="grid gap-1">
            <dt className="group-label">{t(key)}</dt>
            <dd>{notes[key]}</dd>
          </div>
        ))}
        {notes.quotes.length > 0 && (
          <div className="grid gap-1.5">
            <dt className="group-label">{t('quotes')}</dt>
            {notes.quotes.map((quote) => (
              <dd key={quote} className="inlay p-3 text-muted-foreground">
                {t('quote', { quote })}
              </dd>
            ))}
          </div>
        )}
      </dl>
      <WebLink
        href={paper.url}
        className="inline-flex w-fit items-center gap-1 text-sm font-semibold text-primary underline-offset-2 hover:underline"
      >
        {t('link')}
        <ArrowUpRight className="size-4" aria-hidden />
      </WebLink>
    </ReadingBox>
  );
}

/** Opens a paper's box from anywhere in the report. */
export function usePaperBox(papers: ResearchPaper[]) {
  const [rank, setRank] = useState<number | null>(null);
  const paper = papers.find((p) => p.rank === rank);
  return {
    open: setRank,
    box: paper ? <PaperBox paper={paper} onClose={() => setRank(null)} /> : null,
  };
}

/** Statements of the report, each with the papers it rests on: a number opens that paper. */
export function Statements({
  items,
  papers,
  onPaper,
  className,
  bullets = false,
}: {
  items: ResearchStatement[];
  papers: ResearchPaper[];
  onPaper: (rank: number) => void;
  className?: string;
  bullets?: boolean;
}) {
  const t = useTranslations('research');
  const known = new Map(papers.map((p) => [p.rank, p]));
  return (
    <ul
      className={cn('grid gap-2.5', bullets && 'list-disc pl-5 marker:text-primary/60', className)}
    >
      {items.map((item) => (
        <li key={item.text}>
          {item.text}{' '}
          {/* A statement on every paper needs no number: it is about the whole list. */}
          {item.papers.length < papers.length &&
            item.papers
              .flatMap((rank) => known.get(rank) ?? [])
              .map((paper) => (
                <button
                  key={paper.rank}
                  type="button"
                  onClick={() => onPaper(paper.rank)}
                  title={nameOf(paper)}
                  aria-label={t('paper', { rank: paper.rank, name: nameOf(paper) })}
                  className="mx-0.5 inline-flex h-5 min-w-5 cursor-pointer items-center justify-center rounded-md bg-info px-1 align-[1px] text-xs font-semibold text-info-foreground transition-[background-color,scale] duration-150 outline-none hover:bg-info/70 focus-visible:ring-[3px] focus-visible:ring-ring/30 active:scale-95"
                >
                  {paper.rank}
                </button>
              ))}
        </li>
      ))}
    </ul>
  );
}

function CountBars({
  title,
  of,
  sides,
}: {
  title?: string;
  of: number;
  sides: { side: string; count: number }[];
}) {
  return (
    <div className="grid gap-2">
      {title && <h3 className="text-sm font-semibold">{title}</h3>}
      <dl className="grid gap-2 text-sm">
        {sides.map((s) => (
          <div key={s.side} className="grid gap-1">
            <dt className="text-muted-foreground">{s.side}</dt>
            <dd className="flex items-center gap-2">
              <span aria-hidden className="h-2 flex-1 overflow-hidden rounded-full bg-chart-plan">
                <span
                  className="block h-full rounded-full bg-chart-on-time"
                  style={{ width: `${(s.count / of) * 100}%` }}
                />
              </span>
              <span className="w-6 text-right font-semibold tabular-nums">{s.count}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** How many studies found what, over every one on the question, and by kind of case if it differs. */
export function Count({ tally }: { tally: NonNullable<ResearchReport['tally']> }) {
  const t = useTranslations('research.count');
  return (
    <section className="surface grid gap-4 p-5">
      <div className="grid gap-1">
        <h2 className="section-title">{t('title', { count: tally.of })}</h2>
        <p className="text-sm text-muted-foreground">{t('note')}</p>
      </div>
      <CountBars of={tally.of} sides={tally.sides} />
      {tally.groups.length > 0 && (
        <div className="grid gap-2.5">
          <h3 className="group-label">{t('split')}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {tally.groups.map((g) => (
              <div key={g.group} className="well p-4">
                <CountBars title={`${g.group} · ${g.of}`} of={g.of} sides={g.sides} />
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

/** The best papers, best first: each row opens the paper. */
export function PaperRows({
  papers,
  onPaper,
}: {
  papers: ResearchPaper[];
  onPaper: (rank: number) => void;
}) {
  const t = useTranslations('research');
  const tStudy = useTranslations('research.study');
  const cell = (label: string, children: ReactNode) => (
    <span className="grid content-start gap-0.5">
      <span className="text-xs font-medium text-muted-foreground lg:sr-only">{label}</span>
      {children}
    </span>
  );
  return (
    <div className="grid gap-2">
      <div
        aria-hidden
        className="hidden grid-cols-[2rem_1.1fr_1.3fr_1.5fr_1.5fr] gap-4 px-4 text-xs font-medium text-muted-foreground lg:grid"
      >
        <span />
        <span>{t('columns.paper')}</span>
        <span>{t('columns.compared')}</span>
        <span>{t('columns.finding')}</span>
        <span>{t('columns.different')}</span>
      </div>
      <ol className="grid gap-2">
        {papers.map((p) => (
          <li key={p.rank}>
            <button
              type="button"
              onClick={() => onPaper(p.rank)}
              title={t('openPaper')}
              className="surface-link grid w-full cursor-pointer gap-3 p-4 text-left text-sm leading-relaxed lg:grid-cols-[2rem_1.1fr_1.3fr_1.5fr_1.5fr] lg:gap-4"
            >
              <span className="flex size-7 items-center justify-center rounded-lg bg-info text-sm font-bold text-info-foreground">
                {p.rank}
              </span>
              <span className="grid content-start gap-0.5">
                <span className="font-semibold">{nameOf(p)}</span>
                <span className="text-xs text-muted-foreground">{p.journal}</span>
                <span className="text-xs text-muted-foreground">{tStudy(p.study)}</span>
              </span>
              {cell(t('columns.compared'), p.notes.compared)}
              {cell(
                t('columns.finding'),
                <>
                  {p.side && <span className="font-semibold">{p.side}</span>}
                  <span className={cn(p.side && 'text-muted-foreground')}>
                    {p.side && p.notes.figures ? p.notes.figures : p.notes.finding}
                  </span>
                </>,
              )}
              {cell(t('columns.different'), p.notes.different)}
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Three papers for the chat: the best ones or, when they disagree, the best of each side first. */
function threeOf(papers: ResearchPaper[]): ResearchPaper[] {
  const sides = [...new Set(papers.map((p) => p.side).filter(Boolean))];
  const firsts = sides.map((side) => papers.find((p) => p.side === side)!);
  const chosen = [...new Set([...firsts, ...papers])].slice(0, 3);
  return papers.filter((p) => chosen.includes(p));
}

/** A few of the papers, short, under the answer in the chat. */
export function TopPapers({
  papers,
  onPaper,
}: {
  papers: ResearchPaper[];
  onPaper: (rank: number) => void;
}) {
  const t = useTranslations('research');
  return (
    <ol className="grid gap-1.5" aria-label={t('topThree')}>
      {threeOf(papers).map((p) => (
        <li key={p.rank}>
          <button
            type="button"
            onClick={() => onPaper(p.rank)}
            title={t('openPaper')}
            className="inlay flex w-full cursor-pointer gap-3 p-3 text-left text-sm transition-[background-color,box-shadow] duration-150 outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/30"
          >
            <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-info text-xs font-bold text-info-foreground">
              {p.rank}
            </span>
            <span className="grid min-w-0 gap-0.5">
              <span>
                <span className="font-semibold">{nameOf(p)}</span>
                {p.side && <span className="text-muted-foreground"> · {p.side}</span>}
              </span>
              <span className="text-muted-foreground">{p.notes.finding}</span>
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** The other papers on the question, in a box: one line each. */
export function OthersButton({ run }: { run: ResearchRun }) {
  const t = useTranslations('research');
  const [open, setOpen] = useState(false);
  if (run.others.length === 0) return null;
  const title = t('others', { count: run.others.length });
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        {title}
      </Button>
      {open && (
        <ReadingBox title={title} text={t('othersText')} onClose={() => setOpen(false)}>
          <ul className="grid gap-2 text-sm">
            {run.others.map((p) => (
              <li key={p.url} className="well grid gap-1 p-3">
                <span className="flex flex-wrap items-center gap-2">
                  <WebLink
                    href={p.url}
                    className="font-semibold underline-offset-2 hover:underline"
                  >
                    {nameOf(p)}
                  </WebLink>
                  {p.counted && <Pill tone="neutral">{t('counted')}</Pill>}
                  {p.side && <span className="text-xs text-muted-foreground">{p.side}</span>}
                </span>
                <span className="text-muted-foreground">{p.says || p.title}</span>
              </li>
            ))}
          </ul>
        </ReadingBox>
      )}
    </>
  );
}

/** What was asked, how many papers were looked at, and every search that left COAL. */
export function SearchedButton({ run }: { run: ResearchRun }) {
  const t = useTranslations('research');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <SearchCheck aria-hidden />
        {t('searched')}
      </Button>
      {open && (
        <ReadingBox
          title={t('searched')}
          text={t('searchedText', { found: run.counts?.found ?? 0 })}
          onClose={() => setOpen(false)}
        >
          <div className="grid gap-1 text-sm">
            <h3 className="group-label">{t('asked')}</h3>
            <p>{run.asked}</p>
          </div>
          <div className="grid gap-2 text-sm">
            <h3 className="group-label">{t('searchesTitle')}</h3>
            <p className="text-muted-foreground">{t('searchesNote')}</p>
            <ul className="grid gap-1.5">
              {run.searches.map((s, i) => (
                <li key={i} className="well grid gap-1 p-3">
                  <span className="font-mono text-xs break-words">{s.query}</span>
                  <span className="text-xs text-muted-foreground">
                    {s.source} · {t('found', { count: s.found })} · {formatDateTime(s.at)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </ReadingBox>
      )}
    </>
  );
}

/** Saves the whole report to a project, after asking which one. */
export function SaveButton({ run, size }: { run: ResearchRun; size?: 'sm' }) {
  const t = useTranslations('research.save');
  const id = useId();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [projectId, setProjectId] = useState('');
  const projects = useProjectOptions(open);
  const save = useMutation({
    mutationFn: () => api(saveResearch, { params: { id: run.id }, body: { projectId } }),
    onSuccess: () => {
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.research });
      void queryClient.invalidateQueries({ queryKey: queryKeys.sources(projectId) });
      setProjectId('');
    },
  });
  if (!run.mine || !run.report || run.papers.length === 0) return null;
  const saved = new Set(run.savedTo.map((p) => p.id));
  return (
    <>
      <Button
        variant="outline"
        {...(size && { size })}
        onClick={() => {
          save.reset();
          setOpen(true);
        }}
      >
        <FolderPlus aria-hidden />
        {t('button')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('title')}
        text={t('text')}
        confirmLabel={save.isPending ? t('saving') : t('yes')}
        pending={save.isPending}
        confirmDisabled={!projectId}
        error={save.error}
        onConfirm={() => save.mutate()}
      >
        <div className="grid gap-2">
          <Label htmlFor={id}>{t('project')}</Label>
          <select
            id={id}
            className={selectClass}
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
          >
            <option value="">{t('choose')}</option>
            {(projects.data ?? [])
              .filter((p) => !saved.has(p.id))
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} · {p.name}
                </option>
              ))}
          </select>
        </div>
      </ConfirmDialog>
    </>
  );
}

export function SavedTo({ run }: { run: ResearchRun }) {
  const t = useTranslations('research.save');
  if (run.savedTo.length === 0) return null;
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
      {run.savedTo.map((p) => (
        <Link
          key={p.id}
          href={`/projects/${p.id}`}
          className="font-medium underline-offset-2 hover:text-foreground hover:underline"
        >
          {t('saved', { project: `${p.code} · ${p.name}` })}
        </Link>
      ))}
    </p>
  );
}

const STAGES = ['searching', 'judging', 'reading', 'writing', 'checking'] as const;

/** What a research is doing now, in one line, for the person who waits. */
export function Progress({ run }: { run: ResearchRun }) {
  const t = useTranslations('research.progress');
  const tResearch = useTranslations('research');
  const tConfirm = useTranslations('confirm.research');
  const queryClient = useQueryClient();
  const [stopping, setStopping] = useState(false);
  const stop = useMutation({
    mutationFn: () => api(stopResearch, { params: { id: run.id } }),
    onSuccess: () => {
      setStopping(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.research });
    },
  });
  const stage = run.progress?.stage ?? null;
  const count = (n: number | null | undefined) => n ?? 0;
  const done = stage ? STAGES.indexOf(stage) + 1 : 0;
  return (
    <div className="grid gap-3 text-sm">
      <p className="flex items-start gap-2.5" aria-live="polite">
        <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-primary" aria-hidden />
        <span className="font-medium">
          {t(stage ?? 'queued', {
            found: count(run.progress?.found),
            relevant: count(run.progress?.relevant),
            reading: count(run.progress?.reading),
          })}
        </span>
      </p>
      <span aria-hidden className="flex gap-1">
        {STAGES.map((s, i) => (
          <span
            key={s}
            className={cn(
              'h-1 flex-1 rounded-full transition-colors duration-500',
              i < done ? 'bg-chart-on-time' : 'bg-chart-plan',
            )}
          />
        ))}
      </span>
      <p className="text-muted-foreground">{t('leave')}</p>
      {run.mine && (
        <div>
          <Button size="sm" variant="outline" onClick={() => setStopping(true)}>
            {stop.isPending || stop.isSuccess ? tResearch('stopping') : tResearch('stop')}
          </Button>
          <ConfirmDialog
            open={stopping}
            onOpenChange={setStopping}
            title={tConfirm('stopTitle')}
            text={tConfirm('stopText')}
            confirmLabel={tConfirm('stopYes')}
            pending={stop.isPending}
            error={stop.error}
            onConfirm={() => stop.mutate()}
          />
        </div>
      )}
    </div>
  );
}
