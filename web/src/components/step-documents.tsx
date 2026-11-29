'use client';

import { getVersionLinks, type DocumentSummary } from '@coal/shared';
import { Download, Eye } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { AddDocument } from '@/components/add-document';
import { AttachmentsAndSources } from '@/components/attachments-sources';
import { ProblemMessage } from '@/components/problem-message';
import { DocumentStatusBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useOpenLink } from '@/lib/open-link';

/**
 * One document in a list: its number and title as the link to the document's page (its versions),
 * its type, versions and state. Preview opens the latest version's PDF in a new tab and Download
 * saves its file (the Word file where there is one, the PDF otherwise): both stay on the list.
 */
export function DocumentListItem({ doc }: { doc: DocumentSummary }) {
  const t = useTranslations('documents');
  const link = useOpenLink();
  const n = doc.latestVersionNo;
  const links = () => api(getVersionLinks, { params: { id: doc.id, n } });
  return (
    <li className="grid gap-1 rounded-md border bg-background p-2">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={`/projects/${doc.projectId}/documents/${doc.id}`}
          className="font-medium underline-offset-2 hover:underline"
        >
          <span className="font-mono text-xs">{doc.number}</span> · {doc.title}
        </Link>
        <span className="ml-auto">
          <DocumentStatusBadge status={doc.status} rev={doc.approvedRev} />
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="text-xs text-muted-foreground">
          {doc.type.kind === 'record' ? t('signoffRecord') : doc.type.name} ·{' '}
          {t('versions', { count: n })}
          {doc.restricted && <> · {t('restrictedShort')}</>}
        </p>
        <span className="ml-auto flex flex-wrap gap-1">
          {doc.latestHasPdf && (
            <Button
              size="xs"
              variant="outline"
              disabled={link.pending}
              aria-label={t('previewOf', { number: doc.number })}
              title={t('previewHint', { n })}
              onClick={() => link.open(async () => (await links()).pdf?.url ?? null, { pdf: true })}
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
              onClick={() =>
                link.open(
                  async () => {
                    const found = await links();
                    return (found.file ?? found.pdf)?.url ?? null;
                  },
                  { download: true },
                )
              }
            >
              <Download aria-hidden />
              {t('download')}
            </Button>
          )}
        </span>
      </div>
      <ProblemMessage error={link.error} />
    </li>
  );
}

/** A step's documents, a way to add one while the step is open, and its attachments and sources. */
export function StepDocuments({
  projectId,
  stepKey,
  documents,
  canAdd,
}: {
  projectId: string;
  stepKey: string;
  documents: DocumentSummary[];
  canAdd: boolean;
}) {
  const t = useTranslations('documents');
  return (
    <div className="grid gap-2">
      <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {t('heading')}
      </h4>
      {documents.length === 0 ? (
        <p className="text-muted-foreground">{t('none')}</p>
      ) : (
        <ul className="grid gap-1.5">
          {documents.map((doc) => (
            <DocumentListItem key={doc.id} doc={doc} />
          ))}
        </ul>
      )}
      {documents.some((d) => d.type.kind === 'record') && (
        <p className="text-xs text-muted-foreground">{t('signoffNote')}</p>
      )}
      {canAdd && <AddDocument projectId={projectId} stepKey={stepKey} />}
      <AttachmentsAndSources projectId={projectId} target={{ stepKey }} />
    </div>
  );
}
