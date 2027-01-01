'use client';

import { getDesignVersionLinks, type Design, type DesignVersion } from '@coal/shared';
import { useMutation } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { DoubtOfPart } from '@/components/design/built-lines';
import { ModelFrame } from '@/components/model-frame';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { openVersion } from '@/lib/designs';
import { formatSize, formatTime } from '@/lib/format';
import { useOpenLink } from '@/lib/open-link';
import { useSaving } from '@/lib/saving';
import { AT_ONCE, useSolidWorks } from '@/lib/solidworks';

/**
 * Saves the open part as a new version, with a line on why. Nothing is handed in. The button says that it goes on
 * while the box is closed, and that it came to nothing.
 */
function SaveToCoal({ design }: { design: Design }) {
  const t = useTranslations('panel.save');
  const { saving, save, write, open, close } = useSaving(design);
  const { isOpen = false, note, busy = false, step, doubt, error } = saving;
  const doing = step ? t('sending', { n: step.done + 1, of: step.of }) : t('preparing');
  return (
    <>
      <Button onClick={open}>
        {busy && !isOpen && <Loader2 className="animate-spin" aria-hidden />}
        {busy && !isOpen ? doing : t('button')}
      </Button>
      {!isOpen && <ProblemMessage error={error} />}
      <Dialog open={isOpen} onOpenChange={(next) => !next && close()}>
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
              disabled={busy}
              onChange={(event) => write(event.target.value)}
            />
          </div>
          <DoubtOfPart doubt={doubt} />
          <ProblemMessage error={error} />
          <Button disabled={busy} onClick={() => void save()}>
            {busy ? doing : t(doubt ? 'allTheSame' : 'button')}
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
    ...AT_ONCE,
    mutationFn: () => openVersion(design, version.versionNo),
    onSuccess: onClose,
  });
  const native = version.files.some((f) => f.role === 'native');
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      {/* No wider than the box: a long name of a file is cut off, and its buttons stay in view. */}
      <DialogContent className="grid-cols-1">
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
        <ul className="grid grid-cols-1 gap-1.5">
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
