'use client';

import { getVersionLinks, type VersionSummary } from '@coal/shared';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ModelFrame } from '@/components/model-frame';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { selectClass } from '@/components/ui/select-class';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * Two versions of a 3D model side by side, in a large box (P156): each is turned on its own, so a
 * person can look at the same corner of both. A version with no view says so.
 */
export function ModelCompareDialog({
  open,
  onOpenChange,
  docId,
  title,
  versions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  docId: string;
  title: string;
  versions: VersionSummary[];
}) {
  const t = useTranslations('model');
  const ordered = [...versions].sort((a, b) => b.versionNo - a.versionNo);
  const [right, setRight] = useState(ordered[0]?.versionNo ?? 1);
  const [left, setLeft] = useState(ordered[1]?.versionNo ?? 1);
  const label = (v: VersionSummary) =>
    v.revLabel
      ? t('versionRev', { n: v.versionNo, rev: v.revLabel })
      : t('version', { n: v.versionNo });

  const side = (id: string, heading: string, value: number, set: (n: number) => void) => (
    <section className="flex min-h-0 flex-col gap-2" aria-label={heading}>
      <div className="grid gap-1.5">
        <Label htmlFor={id}>{heading}</Label>
        <select
          id={id}
          className={cn(selectClass, 'w-auto justify-self-start')}
          value={value}
          onChange={(e) => set(Number(e.target.value))}
        >
          {ordered.map((v) => (
            <option key={v.id} value={v.versionNo}>
              {label(v)}
            </option>
          ))}
        </select>
      </div>
      <ModelFrame
        key={value}
        cacheKey={`document:${docId}:${value}`}
        title={t('title', { name: title })}
        getUrl={async () =>
          (await api(getVersionLinks, { params: { id: docId, n: value } })).model?.url ?? null
        }
        className="flex-1"
      />
    </section>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="panel">
        <header className="flex items-center gap-2 bg-card px-3 py-3 shadow-[0_1px_0_rgb(14_26_43/0.07)] sm:px-6 sm:py-4">
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-xl font-bold">{t('compareTitle')}</DialogTitle>
            <DialogDescription className="truncate text-xs text-muted-foreground">
              {title}
            </DialogDescription>
          </div>
          <DialogClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label={t('close')}>
              <X aria-hidden />
            </Button>
          </DialogClose>
        </header>
        {open && (
          <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-3 sm:p-5 md:grid-cols-2">
            {side('model-compare-left', t('earlier'), left, setLeft)}
            {side('model-compare-right', t('later'), right, setRight)}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
