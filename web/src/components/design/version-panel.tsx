'use client';

import { getDesignVersionLinks, type Design, type DesignVersion } from '@coal/shared';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ModelFrame } from '@/components/model-frame';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { openVersion, saveOpenPart, useRefreshDesign } from '@/lib/designs';
import { formatSize, formatTime } from '@/lib/format';
import { useOpenLink } from '@/lib/open-link';
import { useSolidWorks } from '@/lib/solidworks';

/** Saves the open part as a new version, with a line on why. Nothing is handed in. */
function SaveToCoal({ design }: { design: Design }) {
  const t = useTranslations('panel.save');
  const refresh = useRefreshDesign(design);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [step, setStep] = useState<{ done: number; of: number } | null>(null);
  const save = useMutation({
    mutationFn: () => saveOpenPart(design, note, (done, of) => setStep({ done, of })),
    onSuccess: async () => {
      await refresh();
      setOpen(false);
      setNote('');
    },
    onSettled: () => setStep(null),
  });
  return (
    <>
      <Button onClick={() => setOpen(true)}>{t('button')}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">{t('title')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {t('text')}
          </DialogDescription>
          <div className="grid gap-1.5">
            <Label htmlFor="version-note">{t('note')}</Label>
            <Textarea
              id="version-note"
              rows={2}
              value={note}
              maxLength={500}
              placeholder={t('placeholder')}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <ProblemMessage error={save.error} />
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {!save.isPending
              ? t('button')
              : step
                ? t('sending', { n: step.done + 1, of: step.of })
                : t('preparing')}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** One version, opened: its 3D view, its files, and Open in SolidWorks. */
function VersionDialog({
  design,
  version,
  onClose,
}: {
  design: Design;
  version: DesignVersion;
  onClose: () => void;
}) {
  const t = useTranslations('panel.version');
  const solidworks = useSolidWorks();
  const { open: openLink, pending, error } = useOpenLink();
  const links = () =>
    api(getDesignVersionLinks, { params: { id: design.id, n: version.versionNo } });
  const show = useMutation({
    mutationFn: () => openVersion(design, version.versionNo),
    onSuccess: onClose,
  });
  const native = version.files.some((f) => f.role === 'native');
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogTitle className="text-xl font-bold">
          {t('title', { n: version.versionNo })}
        </DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {version.note || t('noNote')}
        </DialogDescription>
        {version.model?.status === 'ready' ? (
          <ModelFrame
            cacheKey={`design-version:${design.id}:${version.versionNo}`}
            title={t('title', { n: version.versionNo })}
            getUrl={async () => (await links()).view?.url ?? null}
            className="h-72"
          />
        ) : version.model?.status === 'waiting' ? (
          <p className="empty-note">{t('viewComing')}</p>
        ) : null}
        <ul className="grid gap-1.5">
          {version.files
            .filter((f) => f.role !== 'native' || design.can.openFiles)
            .map((f) => (
              <li key={f.id} className="well flex items-center justify-between gap-3 p-3 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{f.name}</span>
                  <span className="text-xs text-muted-foreground">{formatSize(f.size)}</span>
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() =>
                    openLink(
                      async () =>
                        (await links()).files.find((l) => l.id === f.id)?.link.url ?? null,
                      { download: true },
                    )
                  }
                >
                  {t('download')}
                </Button>
              </li>
            ))}
        </ul>
        <ProblemMessage error={error ?? show.error} />
        {solidworks.ready && native && design.can.openFiles && (
          <Button disabled={show.isPending} onClick={() => show.mutate()}>
            {show.isPending ? t('opening') : t('open')}
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Every version of a design, newest first, and the button that saves another. */
export function VersionPanel({ design }: { design: Design }) {
  const t = useTranslations('panel.versions');
  const solidworks = useSolidWorks();
  const [shown, setShown] = useState<number | null>(null);
  const version = design.versions.find((v) => v.versionNo === shown);
  return (
    <div className="grid gap-4 p-4">
      {design.can.write &&
        (solidworks.ready ? (
          <SaveToCoal design={design} />
        ) : (
          <p className="well p-3 text-sm text-muted-foreground">{t('onlyInSolidWorks')}</p>
        ))}
      {design.versions.length === 0 && <p className="empty-note">{t('none')}</p>}
      <ul className="grid gap-2.5">
        {design.versions.map((v) => (
          <li key={v.versionNo}>
            <button
              type="button"
              className="surface-link grid w-full cursor-pointer gap-0.5 p-4 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30"
              onClick={() => setShown(v.versionNo)}
            >
              <span className="font-semibold">{t('version', { n: v.versionNo })}</span>
              {v.note && <span className="text-sm">{v.note}</span>}
              <span className="text-xs text-muted-foreground">
                {t('by', { name: v.createdBy.name, when: formatTime(v.createdAt) })}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {version && (
        <VersionDialog design={design} version={version} onClose={() => setShown(null)} />
      )}
    </div>
  );
}
