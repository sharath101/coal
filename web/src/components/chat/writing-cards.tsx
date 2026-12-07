'use client';

import { getVersionLinks, stepLabel, type DraftRef, type IdeaRef } from '@coal/shared';
import { Eye, FileText, FolderPlus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { PdfPreviewDialog } from '@/components/pdf-preview-dialog';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useDocument, useProductLines } from '@/lib/queries';

/**
 * A draft the assistant saved: what it is and what is still missing. **Preview** opens the draft
 * in a large box over the chat; the other button goes to the document's step in the project,
 * where it is worked on and handed in (P156).
 */
export function DraftCard({ draft }: { draft: DraftRef }) {
  const t = useTranslations('workstation.draft');
  const [previewing, setPreviewing] = useState(false);
  // Drafts saved before the card carried its step: the document says which step it is.
  const document = useDocument(draft.documentId, null, { enabled: !draft.stepKey });
  const stepKey = draft.stepKey ?? document.data?.stepKey;
  const links = () =>
    api(getVersionLinks, { params: { id: draft.documentId, n: draft.versionNo } });
  return (
    <section
      aria-label={t('label')}
      className="grid animate-rise gap-2 rounded-2xl bg-card p-4 text-sm shadow-card"
    >
      <header className="flex items-start gap-2">
        <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="grid">
          <span className="group-label">{t('label')}</span>
          <h4 className="font-medium">{draft.title}</h4>
          <span className="text-xs text-muted-foreground">
            {t('version', { no: draft.versionNo })}
          </span>
        </div>
      </header>
      {draft.gaps.length > 0 && (
        <p className="rounded-lg bg-warning px-2.5 py-1.5 text-warning-foreground">
          {t('gaps', { list: draft.gaps.join(', ') })}
        </p>
      )}
      <p className="text-xs text-muted-foreground">{t('note')}</p>
      <footer className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => setPreviewing(true)}>
          <Eye aria-hidden />
          {t('preview')}
        </Button>
        <Button size="sm" asChild>
          <Link
            href={
              stepKey
                ? `/projects/${draft.projectId}?step=${encodeURIComponent(stepKey)}`
                : `/projects/${draft.projectId}`
            }
          >
            {stepKey ? t('goToStep', { step: stepLabel(stepKey) }) : t('goToProject')}
          </Link>
        </Button>
      </footer>
      <PdfPreviewDialog
        open={previewing}
        onOpenChange={setPreviewing}
        title={draft.title}
        subtitle={t('version', { no: draft.versionNo })}
        cacheKey={`draft:${draft.documentId}:${draft.versionNo}`}
        getUrl={async () => (await links()).pdf?.url ?? null}
        getDownloadUrl={async () => {
          const found = await links();
          return (found.file ?? found.pdf)?.url ?? null;
        }}
      />
    </section>
  );
}

/** The address of the new-project page with this idea filled in. */
export function goHref(idea: IdeaRef): string {
  const params = new URLSearchParams({
    name: idea.name,
    description: idea.description,
    productLineId: idea.productLineId,
  });
  return `/projects/new?${params.toString()}`;
}

/**
 * An idea the assistant worked out as a project: the concept, and one box for each person who would
 * get work. Creating it (Go) is the person's own act on the new-project page, filled in from here.
 */
export function IdeaCard({ idea }: { idea: IdeaRef }) {
  const t = useTranslations('workstation.idea');
  const lines = useProductLines();
  const line = lines.data?.find((l) => l.id === idea.productLineId);

  // One box for each person (or whoever would give it out, or the waiting queue) with the work
  // they would get.
  const boxes = new Map<string, { who: string; work: string[] }>();
  for (const task of idea.preview.tasks) {
    const who =
      task.assignee?.name ??
      (task.assigners.length > 0
        ? t('toAssign', { names: task.assigners.map((p) => p.name).join(', ') })
        : (task.queueRole?.name ?? t('nobody')));
    const box = boxes.get(who) ?? { who, work: [] };
    box.work.push(task.stepKey ? `${task.stepKey} · ${task.title}` : task.title);
    boxes.set(who, box);
  }

  return (
    <section
      aria-label={t('label')}
      className="grid animate-rise gap-3 rounded-2xl bg-card p-4 text-sm shadow-card"
    >
      <header className="flex items-start gap-2">
        <FolderPlus className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="grid">
          <span className="group-label">{t('label')}</span>
          <h4 className="font-medium">{idea.name}</h4>
          {line && <span className="text-xs text-muted-foreground">{line.name}</span>}
        </div>
      </header>
      {idea.description && <p className="whitespace-pre-line">{idea.description}</p>}
      <div className="grid gap-2">
        <h5 className="group-label">{t('whoGetsWhat')}</h5>
        <ul className="grid gap-2 sm:grid-cols-2">
          {[...boxes.values()].map((box) => (
            <li key={box.who} className="well grid gap-0.5 p-3.5">
              <span className="font-medium">{box.who}</span>
              <ul className="grid gap-0.5 text-xs text-muted-foreground">
                {box.work.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        {idea.preview.warnings.map((w) => (
          <p key={w} className="rounded-lg bg-warning px-2.5 py-1.5 text-warning-foreground">
            {w}
          </p>
        ))}
      </div>
      <footer className="flex flex-wrap items-center gap-2">
        <Button size="sm" asChild>
          <Link href={goHref(idea)}>{t('review')}</Link>
        </Button>
        <span className="text-xs text-muted-foreground">{t('note')}</span>
      </footer>
    </section>
  );
}
