'use client';

import {
  activateTemplate,
  createTemplate,
  getTemplateLinks,
  type DocumentTypeView,
  type TemplateSummary,
} from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Eye, FileText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ProblemMessage } from '@/components/problem-message';
import { Pill } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useOpenLink } from '@/lib/open-link';
import { queryKeys } from '@/lib/queries';
import { uploadFile } from '@/lib/upload';

/** Opens a form's PDF in a new tab, or saves its Word file. */
function useFormLinks() {
  const link = useOpenLink();
  return {
    link,
    preview: (id: string) =>
      link.open(async () => (await api(getTemplateLinks, { params: { id } })).sample?.url ?? null, {
        pdf: true,
      }),
    download: (id: string) =>
      link.open(
        async () => {
          const found = await api(getTemplateLinks, { params: { id } });
          return (found.form ?? found.docx)?.url ?? null;
        },
        { download: true },
      ),
  };
}

/** Makes a version the one in use, after asking. `which` chooses the words: a new one, or an old one again. */
function UseVersion({
  type,
  template,
  which,
}: {
  type: DocumentTypeView;
  template: TemplateSummary;
  which: 'approve' | 'useAgain';
}) {
  const t = useTranslations('documentsPage');
  const tConfirm = useTranslations('confirm.documentType');
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const activate = useMutation({
    mutationFn: () => api(activateTemplate, { params: { id: template.id } }),
    onSuccess: async () => {
      setConfirming(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.templates }),
        queryClient.invalidateQueries({ queryKey: queryKeys.documentTypes }),
      ]);
    },
  });
  return (
    <>
      <Button
        size="sm"
        variant={which === 'approve' ? 'default' : 'outline'}
        onClick={() => {
          activate.reset();
          setConfirming(true);
        }}
      >
        {t(which)}
      </Button>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={tConfirm(`${which}Title`, { name: type.name })}
        text={tConfirm(`${which}Text`)}
        confirmLabel={tConfirm(`${which}Yes`)}
        pending={activate.isPending}
        error={activate.error}
        onConfirm={() => activate.mutate()}
      />
    </>
  );
}

/** The box that adds a new file for a document: attach it and say why. */
function UploadDialog({
  type,
  replacing,
  onClose,
}: {
  type: DocumentTypeView;
  /** There is a file already, so the reason for a new one is asked. */
  replacing: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('documentsPage');
  const id = useId();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [reason, setReason] = useState('');
  const notDocx = file !== null && !file.name.toLowerCase().endsWith('.docx');
  const upload = useMutation({
    mutationFn: async (chosen: File) => {
      const stored = await uploadFile(chosen);
      return api(createTemplate, {
        body: { documentType: type.code, docxFileId: stored.id, notes: reason.trim() },
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.templates });
      onClose();
    },
  });
  const ready = !!file && !notDocx && (!replacing || reason.trim().length > 0);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle className="text-lg font-semibold">
          {t('uploadTitle', { name: type.name })}
        </DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {t('uploadIntro')}
        </DialogDescription>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (file && ready) upload.mutate(file);
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor={`${id}-file`}>{t('uploadFile')}</Label>
            <Input
              id={`${id}-file`}
              type="file"
              accept=".docx"
              onChange={(e) => {
                upload.reset();
                setFile(e.target.files?.[0] ?? null);
              }}
            />
            {notDocx && <p className="text-sm text-destructive">{t('onlyDocx')}</p>}
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-reason`}>{t('uploadReason')}</Label>
            <Textarea
              id={`${id}-reason`}
              rows={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">{t('uploadReasonHelp')}</p>
          </div>
          <ProblemMessage
            error={upload.error}
            overrides={{ VALIDATION_FAILED: t('uploadFailed') }}
          />
          <div className="flex gap-2">
            <Button type="submit" disabled={!ready || upload.isPending}>
              {upload.isPending ? t('uploading') : t('uploadYes')}
            </Button>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('cancel')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The box that lists every version of a document's file, newest first. */
function VersionsDialog({
  type,
  versions,
  onClose,
}: {
  type: DocumentTypeView;
  versions: TemplateSummary[];
  onClose: () => void;
}) {
  const t = useTranslations('documentsPage');
  const { link, preview, download } = useFormLinks();
  const state = { active: 'inUse', draft: 'notApproved', retired: 'replaced' } as const;
  const tone = { active: 'good', draft: 'waiting', retired: 'neutral' } as const;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle className="text-lg font-semibold">
          {t('versionsTitle', { name: type.name })}
        </DialogTitle>
        {versions.length === 0 ? (
          <DialogDescription className="text-sm text-muted-foreground">
            {t('versionsNone')}
          </DialogDescription>
        ) : (
          <ul className="grid gap-2">
            {versions.map((v) => (
              <li key={v.id} className="grid gap-2 rounded-lg border p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {t('versionLine', {
                      n: v.version,
                      name: v.addedBy.name,
                      when: formatDateTime(v.addedAt),
                    })}
                  </span>
                  <Pill tone={tone[v.status]}>{t(state[v.status])}</Pill>
                </div>
                {v.notes && (
                  <p className="text-muted-foreground">{t('versionReason', { reason: v.notes })}</p>
                )}
                <div className="flex flex-wrap gap-1">
                  {v.hasSample && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={link.pending}
                      onClick={() => preview(v.id)}
                    >
                      <Eye aria-hidden />
                      {t('preview')}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={link.pending}
                    onClick={() => download(v.id)}
                  >
                    <Download aria-hidden />
                    {t('download')}
                  </Button>
                  {v.status !== 'active' && (
                    <UseVersion
                      type={type}
                      template={v}
                      which={v.status === 'draft' ? 'approve' : 'useAgain'}
                    />
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <ProblemMessage error={link.error} />
        <div>
          <Button variant="ghost" onClick={onClose}>
            {t('close')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A document's own file on the Documents page: Jayon's form for it, with Preview and Download for
 * everyone. The people who keep the list also add a new one (a box asks for the file and the
 * reason) and approve it; every earlier version is one button away, not on the page.
 */
export function DocumentFormFile({
  type,
  versions,
  manager,
}: {
  type: DocumentTypeView;
  /** Every version, newest first. Empty for someone who doesn't keep the list. */
  versions: TemplateSummary[];
  manager: boolean;
}) {
  const t = useTranslations('documentsPage');
  const { link, preview, download } = useFormLinks();
  const [box, setBox] = useState<'upload' | 'versions' | null>(null);
  const active = type.activeTemplate;
  // A file added after the one in use, and not approved yet.
  const waiting = versions.find((v) => v.status === 'draft' && v.version > (active?.version ?? 0));
  const earlier = versions.filter((v) => v.id !== active?.id && v.id !== waiting?.id);

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted/40 p-2">
        <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className={active ? 'font-medium' : 'text-muted-foreground'}>
          {active ? active.name : t('noForm')}
        </span>
        <span className="ml-auto flex flex-wrap gap-1">
          {active && (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={link.pending}
                onClick={() => preview(active.id)}
              >
                <Eye aria-hidden />
                {t('preview')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={link.pending}
                onClick={() => download(active.id)}
              >
                <Download aria-hidden />
                {t('download')}
              </Button>
            </>
          )}
          {manager && (
            <Button size="sm" variant="outline" onClick={() => setBox('upload')}>
              {t('addNew')}
            </Button>
          )}
          {manager && earlier.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setBox('versions')}>
              {t('previousVersions')}
            </Button>
          )}
        </span>
      </div>
      {manager && waiting && (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-warning p-2 text-warning-foreground">
          <span className="min-w-0 flex-1">{t('waiting')}</span>
          {waiting.hasSample && (
            <Button
              size="sm"
              variant="outline"
              disabled={link.pending}
              onClick={() => preview(waiting.id)}
            >
              <Eye aria-hidden />
              {t('preview')}
            </Button>
          )}
          <UseVersion type={type} template={waiting} which="approve" />
        </div>
      )}
      <ProblemMessage error={link.error} />
      {box === 'upload' && (
        <UploadDialog
          type={type}
          replacing={!!active || versions.length > 0}
          onClose={() => setBox(null)}
        />
      )}
      {box === 'versions' && (
        <VersionsDialog type={type} versions={earlier} onClose={() => setBox(null)} />
      )}
    </div>
  );
}
