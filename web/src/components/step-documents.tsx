'use client';

import {
  documentHref,
  getVersionLinks,
  type DocumentSummary,
  type StepDocument,
} from '@coal/shared';
import { Download, Eye } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { AddDocument } from '@/components/add-document';
import { PdfPreviewDialog } from '@/components/pdf-preview-dialog';
import { ProblemMessage } from '@/components/problem-message';
import { DocumentStatusBadge, Pill } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useOpenLink } from '@/lib/open-link';
import { cn } from '@/lib/utils';

/**
 * One document in a list: its type, versions and state. Its number and title, and its "n
 * versions", open the document's box over the page, with every version (P157). Preview shows the
 * latest version's PDF in a large box and Download saves its file (the Word file where there is
 * one, the PDF otherwise): both stay on the list.
 */
export function DocumentListItem({ doc }: { doc: DocumentSummary }) {
  const t = useTranslations('documents');
  const link = useOpenLink();
  const [previewing, setPreviewing] = useState(false);
  const n = doc.latestVersionNo;
  const links = () => api(getVersionLinks, { params: { id: doc.id, n } });
  const download = async () => {
    const found = await links();
    return (found.file ?? found.pdf)?.url ?? null;
  };
  const href = documentHref(doc.projectId, doc.id, doc.stepKey);
  return (
    <li className="well grid gap-1 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={href} scroll={false} className="font-medium underline-offset-2 hover:underline">
          <span className="font-mono text-xs">{doc.number}</span> · {doc.title}
        </Link>
        <span className="ml-auto">
          <DocumentStatusBadge status={doc.status} rev={doc.approvedRev} />
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="text-xs text-muted-foreground">
          {doc.type.kind === 'record' ? t('signoffRecord') : doc.type.name} ·{' '}
          <Link
            href={href}
            scroll={false}
            className="underline underline-offset-2 transition-colors duration-200 hover:text-primary"
          >
            {t('versions', { count: n })}
          </Link>
          {doc.restricted && <> · {t('restrictedShort')}</>}
        </p>
        <span className="ml-auto flex flex-wrap gap-1">
          {doc.latestHasPdf && (
            <Button
              size="xs"
              variant="outline"
              aria-label={t('previewOf', { number: doc.number })}
              title={t('previewHint', { n })}
              onClick={() => setPreviewing(true)}
            >
              <Eye aria-hidden />
              {t('preview')}
            </Button>
          )}
          {(doc.latestHasPdf || doc.latestFileName) && (
            <Button
              size="xs"
              variant="outline"
              disabled={link.pending}
              aria-label={t('downloadOf', { number: doc.number })}
              title={
                doc.latestFileName
                  ? t('downloadFileHint', { name: doc.latestFileName, n })
                  : t('downloadPdfHint', { n })
              }
              onClick={() => link.open(download, { download: true })}
            >
              <Download aria-hidden />
              {t('download')}
            </Button>
          )}
        </span>
      </div>
      <ProblemMessage error={link.error} />
      {doc.latestHasPdf && (
        <PdfPreviewDialog
          open={previewing}
          onOpenChange={setPreviewing}
          title={`${doc.number} · ${doc.title}`}
          subtitle={t('previewVersion', { n })}
          cacheKey={`document:${doc.id}:${n}`}
          getUrl={async () => (await links()).pdf?.url ?? null}
          getDownloadUrl={download}
        />
      )}
    </li>
  );
}

/**
 * A step's documents, as the step card shows them (P143): what the Documents page lists for the
 * step, each with whether the step needs it, who prepares it and the documents made of it so far,
 * then any other documents and a way to add one while the step is open. Who reviews and signs
 * each, and the step's attachments and sources, are behind "More about this step" (`StepPeopleOfDocuments`).
 */
export function StepDocuments({
  projectId,
  stepKey,
  stepName,
  documents,
  plan,
  finished,
  canAdd,
}: {
  projectId: string;
  stepKey: string;
  stepName: string;
  documents: DocumentSummary[];
  /** The step's documents, from the Documents page. */
  plan: StepDocument[];
  /** The step is over: a document that was never made is no longer asked for. */
  finished: boolean;
  canAdd: boolean;
}) {
  const t = useTranslations('documents');
  const planned = new Set(plan.map((item) => item.code));
  const others = documents.filter((d) => !planned.has(d.type.code));
  const names = (roles: { name: string }[]) => roles.map((r) => r.name).join(', ');
  return (
    <div className="grid gap-2">
      <h4 className="group-label">{t('heading')}</h4>
      {plan.length === 0 && documents.length === 0 && (
        <p className="text-muted-foreground">{t('none')}</p>
      )}
      {plan.length > 0 && (
        <ul className="grid gap-1.5">
          {plan.map((item) => {
            const made = documents.filter((d) => d.type.code === item.code);
            return (
              <li key={item.code} className="well grid gap-1.5 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{item.name}</span>
                  <Pill tone={item.required ? 'active' : 'neutral'}>
                    {t(item.required ? 'required' : 'optional')}
                  </Pill>
                  {/* A document only some people may open says nothing here: "not made yet" could be untrue for them. */}
                  {made.length === 0 && !finished && !item.restricted && (
                    <span
                      className={cn(
                        'ml-auto text-xs',
                        item.required
                          ? 'font-medium text-warning-foreground'
                          : 'text-muted-foreground',
                      )}
                    >
                      {t('notMadeYet')}
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {t('planPreparer', { prepares: names(item.preparedBy) })}
                </p>
                {made.length > 0 && (
                  <ul className="grid gap-1.5">
                    {made.map((doc) => (
                      <DocumentListItem key={doc.id} doc={doc} />
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {others.length > 0 && (
        <>
          {plan.length > 0 && (
            <h5 className="text-xs font-medium text-muted-foreground">{t('otherDocuments')}</h5>
          )}
          <ul className="grid gap-1.5">
            {others.map((doc) => (
              <DocumentListItem key={doc.id} doc={doc} />
            ))}
          </ul>
        </>
      )}
      {canAdd && <AddDocument projectId={projectId} stepKey={stepKey} stepName={stepName} />}
    </div>
  );
}

/**
 * For each of a step's documents: whether it is made from a form, and who prepares, reviews and
 * signs it, as the Documents page says. Shown behind "More about this step".
 */
export function StepPeopleOfDocuments({
  plan,
  hasRecord,
}: {
  plan: StepDocument[];
  /** The step has its sign-off record, which COAL makes itself. */
  hasRecord: boolean;
}) {
  const t = useTranslations('documents');
  const names = (roles: { name: string }[]) => roles.map((r) => r.name).join(', ');
  if (plan.length === 0 && !hasRecord) return null;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="group-label">{t('peopleHeading')}</h4>
        <Link
          href="/documents"
          className="text-xs text-muted-foreground underline-offset-2 hover:underline"
        >
          {t('seeList')}
        </Link>
      </div>
      <ul className="grid gap-1.5">
        {plan.map((item) => (
          <li key={item.code} className="grid gap-0.5">
            <span>
              <span className="font-medium">{item.name}</span>{' '}
              <span className="text-xs text-muted-foreground">
                · {t(item.usesForm ? 'usesForm' : 'anyFile')}
              </span>
            </span>
            <span className="text-xs text-muted-foreground">
              {t('planPeople', {
                prepares: names(item.preparedBy),
                reviews: item.reviewedBy.length > 0 ? names(item.reviewedBy) : t('nobody'),
                signs: item.approvedBy.length > 0 ? names(item.approvedBy) : t('nobodySigns'),
              })}
            </span>
          </li>
        ))}
      </ul>
      {hasRecord && <p className="text-xs text-muted-foreground">{t('signoffNote')}</p>}
    </div>
  );
}
