'use client';

import { getVersionLinks, type DocumentDetail } from '@coal/shared';
import { Columns2, Download, Pencil, Sparkles, Upload, X } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { AskAiLink } from '@/components/ask-ai';
import { AttachmentsAndSources } from '@/components/attachments-sources';
import { ComparePanel } from '@/components/compare-panel';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DocumentForm } from '@/components/document-form';
import { RecordView } from '@/components/document-content';
import { ModelCompareDialog } from '@/components/model-compare-dialog';
import { ModelPanel } from '@/components/model-panel';
import { PdfFrame } from '@/components/pdf-frame';
import { ProblemMessage } from '@/components/problem-message';
import { SignaturePanel } from '@/components/signature-panel';
import { DocumentStatusBadge } from '@/components/status-badge';
import { SubmitPanel } from '@/components/submit-panel';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { UploadVersion } from '@/components/upload-version';
import { VersionList } from '@/components/version-list';
import { api } from '@/lib/api';
import { formatSize } from '@/lib/format';
import { useOpenLink } from '@/lib/open-link';
import { useAfterDocumentChange, useDocument } from '@/lib/queries';
import { workstationHref } from '@/lib/workstation';

const isWord = (mimeType: string) => mimeType.includes('wordprocessingml');

/**
 * One document, in a box over its project's page (P157): the version chosen, large enough to read,
 * and beside it the versions (pick one to read it, download any) and only what this person can do
 * now: upload a new version, fill it in with the assistant, send it for signature, sign. Comparing
 * versions, what is attached and asking the assistant are behind **More**. Nothing here is a page
 * of its own: closing the box leaves the step where it was.
 */
export function DocumentBox({
  projectId,
  documentId,
  onClose,
}: {
  projectId: string;
  documentId: string;
  onClose: () => void;
}) {
  const t = useTranslations('document');
  const [selected, setSelected] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [more, setMore] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** Where the person asked to go while the form has changes that aren't saved: it asks first. */
  const [leaving, setLeaving] = useState<{ to: number | 'close' } | null>(null);
  const document = useDocument(documentId, selected);
  const afterChange = useAfterDocumentChange(projectId);
  const link = useOpenLink();

  const doc = document.data;
  const current = doc?.current ?? null;

  const changed = (updated: DocumentDetail) => {
    const version = updated.current?.versionNo;
    setNotice(
      version && version !== current?.versionNo ? t('savedAsVersion', { n: version }) : null,
    );
    setSelected(version ?? null);
    setUploading(false);
    setEditing(false);
    setDirty(false);
    void afterChange(updated);
  };
  const show = (versionNo: number) => {
    setNotice(null);
    setEditing(false);
    setDirty(false);
    setSelected(versionNo);
  };
  const select = (versionNo: number) => (dirty ? setLeaving({ to: versionNo }) : show(versionNo));
  const close = () => (dirty ? setLeaving({ to: 'close' }) : onClose());
  const download = (versionNo: number) =>
    link.open(
      async () => {
        const found = await api(getVersionLinks, { params: { id: documentId, n: versionNo } });
        return (found.file ?? found.pdf)?.url ?? null;
      },
      { download: true },
    );

  const isLatest = !!doc && !!current && current.versionNo === doc.latestVersionNo;
  const isRecord = doc?.type.kind === 'record';
  const canUpload = !!doc && doc.can.edit && !doc.spec && !!current?.file && isLatest;
  const canEdit = !!doc && doc.can.edit && !!doc.spec && !!current && isLatest;
  const canFill = !!doc && doc.can.edit && !!current?.file && isWord(current.file.mimeType);

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent size="panel">
        <header className="flex items-center gap-2 bg-card px-3 py-3 shadow-[0_1px_0_rgb(14_26_43/0.07)] sm:px-6 sm:py-4">
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-xl font-bold">
              {doc ? doc.title : t('loading')}
            </DialogTitle>
            <DialogDescription className="truncate text-xs text-muted-foreground">
              {doc ? `${doc.number} · ${isRecord ? t('signoffRecord') : doc.type.name}` : ''}
            </DialogDescription>
          </div>
          {doc && <DocumentStatusBadge status={doc.status} rev={doc.approvedRev} />}
          <DialogClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label={t('close')}>
              <X aria-hidden />
            </Button>
          </DialogClose>
        </header>

        {document.error ? (
          <div className="p-6">
            <ProblemMessage error={document.error} />
          </div>
        ) : !doc ? (
          <p className="empty-note p-6">{t('loading')}</p>
        ) : doc.restricted ? (
          <p className="empty-note p-6">{t('restricted')}</p>
        ) : !current ? (
          <p className="empty-note p-6">{t('noVersion')}</p>
        ) : (
          <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
            {/* The version chosen, as large as the box allows. */}
            <div className="flex min-h-[75vh] flex-col gap-3 p-3 sm:p-5 lg:min-h-0 lg:overflow-y-auto">
              {notice && (
                <p
                  role="status"
                  className="animate-rise rounded-xl bg-good p-3.5 text-sm text-good-foreground"
                >
                  {notice}
                </p>
              )}
              {!isLatest && (
                <div className="flex flex-wrap items-center gap-3 rounded-xl bg-warning p-3.5 text-sm text-warning-foreground">
                  <span>{t('earlierVersion', { latest: doc.latestVersionNo })}</span>
                  <Button size="xs" variant="outline" onClick={() => select(doc.latestVersionNo)}>
                    {t('goToLatest')}
                  </Button>
                </div>
              )}
              {editing && doc.spec ? (
                <DocumentForm
                  key={current.id}
                  doc={doc}
                  spec={doc.spec}
                  version={current}
                  onChanged={changed}
                  onDirtyChange={setDirty}
                />
              ) : current.hasPdf ? (
                <PdfFrame
                  key={current.id}
                  cacheKey={`document:${doc.id}:${current.versionNo}`}
                  title={`${doc.title} · ${t('version', { n: current.versionNo })}`}
                  getUrl={async () =>
                    (
                      await api(getVersionLinks, {
                        params: { id: doc.id, n: current.versionNo },
                      })
                    ).pdf?.url ?? null
                  }
                  className="flex-1"
                />
              ) : current.model ? (
                <ModelPanel
                  doc={doc}
                  version={current}
                  onDownload={() => download(current.versionNo)}
                  downloading={link.pending}
                />
              ) : current.file ? (
                <div className="surface grid gap-3 p-5 text-sm">
                  <div>
                    <p className="font-semibold">{current.file.name}</p>
                    <p className="text-muted-foreground">
                      {current.file.mimeType} · {formatSize(current.file.size)}
                    </p>
                  </div>
                  <div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={link.pending}
                      onClick={() => download(current.versionNo)}
                    >
                      <Download aria-hidden />
                      {t('download')}
                    </Button>
                  </div>
                </div>
              ) : current.content ? (
                <div className="surface p-5 text-sm">
                  <RecordView content={current.content} />
                </div>
              ) : null}
            </div>

            {/* The versions, and what this person can do now. */}
            <aside className="grid content-start gap-4 p-3 sm:p-5 lg:overflow-y-auto lg:pl-0">
              <section className="surface grid gap-3 p-4" aria-labelledby="box-versions">
                <h2 id="box-versions" className="section-title">
                  {t('versions')}
                </h2>
                <VersionList
                  versions={doc.versions}
                  selected={current.versionNo}
                  onSelect={select}
                  onDownload={download}
                  downloading={link.pending}
                />
                <ProblemMessage error={link.error} />
                {current.model && doc.versions.length > 1 && (
                  <div>
                    <Button size="sm" variant="outline" onClick={() => setComparing(true)}>
                      <Columns2 aria-hidden />
                      {t('compareModels')}
                    </Button>
                  </div>
                )}
              </section>
              {/* Two versions of a model, side by side, in a box over this one (P163). */}
              {current.model && (
                <ModelCompareDialog
                  key={doc.versions.length}
                  open={comparing}
                  onOpenChange={setComparing}
                  docId={doc.id}
                  title={doc.title}
                  versions={doc.versions}
                />
              )}

              {(canUpload || canEdit || canFill) && (
                <div className="flex flex-wrap gap-2">
                  {canEdit && (
                    <Button
                      size="sm"
                      variant={editing ? 'secondary' : 'outline'}
                      onClick={() =>
                        editing && dirty ? select(current.versionNo) : setEditing(!editing)
                      }
                    >
                      <Pencil aria-hidden />
                      {editing ? t('stopEditing') : t('edit')}
                    </Button>
                  )}
                  {canUpload && (
                    <Button size="sm" variant="outline" onClick={() => setUploading(true)}>
                      <Upload aria-hidden />
                      {t('uploadNewVersion')}
                    </Button>
                  )}
                  {canFill && (
                    <Button asChild size="sm" variant="outline">
                      <Link href={workstationHref({ projectId, documentId: doc.id }, t('fillSay'))}>
                        <Sparkles aria-hidden />
                        {t('fillWithAssistant')}
                      </Link>
                    </Button>
                  )}
                </div>
              )}
              {/* A new version is chosen in a box over this one (P163). */}
              <Dialog open={canUpload && uploading} onOpenChange={setUploading}>
                <DialogContent>
                  <DialogTitle className="text-xl font-bold">{t('uploadNewVersion')}</DialogTitle>
                  <DialogDescription className="text-sm text-muted-foreground">
                    {t('savingMakesNew')}
                  </DialogDescription>
                  <UploadVersion
                    doc={doc}
                    onChanged={changed}
                    onCancel={() => setUploading(false)}
                  />
                </DialogContent>
              </Dialog>
              {doc.can.submit && isLatest && current.status === 'draft' && (
                <SubmitPanel
                  doc={doc}
                  versionNo={current.versionNo}
                  dirty={dirty}
                  onChanged={changed}
                />
              )}
              <SignaturePanel doc={doc} version={current} onChanged={changed} />
              {isRecord && <p className="text-xs text-muted-foreground">{t('signoffNote')}</p>}

              <div>
                <Button size="sm" variant="ghost" onClick={() => setMore(!more)}>
                  {more ? t('less') : t('more')}
                </Button>
              </div>
              {more && (
                <div className="grid gap-4">
                  <div>
                    <AskAiLink pin={{ projectId, documentId: doc.id }} />
                  </div>
                  {doc.spec && (
                    <ComparePanel
                      key={doc.versions.length}
                      docId={doc.id}
                      versions={doc.versions}
                    />
                  )}
                  <div className="surface p-2">
                    <AttachmentsAndSources
                      projectId={projectId}
                      target={{ documentId: doc.id }}
                      defaultOpen
                    />
                  </div>
                </div>
              )}
            </aside>
          </div>
        )}
        <ConfirmDialog
          open={leaving !== null}
          onOpenChange={(open) => !open && setLeaving(null)}
          title={t('discardTitle')}
          text={leaving?.to === 'close' ? t('discardOnClose') : t('discardChanges')}
          confirmLabel={t('discardYes')}
          destructive
          onConfirm={() => {
            const to = leaving?.to;
            setLeaving(null);
            if (to === 'close') onClose();
            else if (to !== undefined) show(to);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
