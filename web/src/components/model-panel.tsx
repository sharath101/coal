'use client';

import { getVersionLinks, type DocumentDetail, type VersionDetail } from '@coal/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { ModelFrame } from '@/components/model-frame';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { formatSize } from '@/lib/format';
import { queryKeys } from '@/lib/queries';

/** How often the box asks again while COAL is still making a view. */
const ASK_AGAIN_MS = 4000;

/** A length for a person: to a tenth of a millimetre, since the view is only a picture. */
const mm = (value: number) => String(Math.round(value * 10) / 10);

/**
 * A version whose file is a 3D model (a STEP file): the model to turn and zoom, its overall size,
 * and the file to download. The STEP file is the document; the view is made from it by COAL and is
 * never what is signed, which the box says. While the view is being made the box asks again by
 * itself; a file COAL could not show is still there to download.
 */
export function ModelPanel({
  doc,
  version,
  onDownload,
  downloading,
}: {
  doc: DocumentDetail;
  version: VersionDetail;
  onDownload: () => void;
  downloading: boolean;
}) {
  const t = useTranslations('model');
  const queryClient = useQueryClient();
  const status = version.model?.status;

  useEffect(() => {
    if (status !== 'waiting') return;
    const timer = setInterval(
      () => void queryClient.invalidateQueries({ queryKey: [...queryKeys.documents, doc.id] }),
      ASK_AGAIN_MS,
    );
    return () => clearInterval(timer);
  }, [status, queryClient, doc.id]);

  const size = version.model?.sizeMm;
  return (
    <div className="flex flex-1 flex-col gap-3">
      {status === 'ready' ? (
        <ModelFrame
          key={version.id}
          cacheKey={`document:${doc.id}:${version.versionNo}`}
          title={t('title', { name: doc.title })}
          getUrl={async () =>
            (await api(getVersionLinks, { params: { id: doc.id, n: version.versionNo } })).model
              ?.url ?? null
          }
          className="flex-1"
        />
      ) : (
        <p className="empty-note surface p-5">
          {status === 'waiting'
            ? t('preparing')
            : status === 'too_large'
              ? t('tooLarge')
              : t('failed')}
        </p>
      )}
      <div className="surface grid gap-3 p-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate font-semibold">{version.file?.name}</p>
            {version.file && (
              <p className="text-muted-foreground">{formatSize(version.file.size)}</p>
            )}
          </div>
          <Button size="sm" variant="outline" disabled={downloading} onClick={onDownload}>
            <Download aria-hidden />
            {t('downloadStep')}
          </Button>
        </div>
        {size && (
          <dl className="well grid gap-1 p-3">
            <dt className="group-label">{t('size')}</dt>
            <dd>{t('sizeValue', { x: mm(size.x), y: mm(size.y), z: mm(size.z) })}</dd>
          </dl>
        )}
        <p className="text-xs text-muted-foreground">{t('signedNote')}</p>
      </div>
    </div>
  );
}
