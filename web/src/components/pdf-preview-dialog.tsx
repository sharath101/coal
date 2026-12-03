'use client';

import { Download, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { PdfFrame } from '@/components/pdf-frame';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { useOpenLink } from '@/lib/open-link';

/**
 * A document's PDF in a box over the page, large enough to read: nearly the whole window on a
 * computer and the whole screen on a phone (P156). Closing it leaves the page as it was.
 */
export function PdfPreviewDialog({
  open,
  onOpenChange,
  title,
  subtitle,
  cacheKey,
  getUrl,
  getDownloadUrl,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** A line under the title, such as the version. */
  subtitle?: string;
  cacheKey: string;
  getUrl: () => Promise<string | null>;
  /** The file Download saves (the Word file where there is one); without it, no Download. */
  getDownloadUrl?: () => Promise<string | null>;
}) {
  const t = useTranslations('pdf');
  const link = useOpenLink();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="panel" {...(!subtitle && { 'aria-describedby': undefined })}>
        <header className="flex items-center gap-2 bg-card px-3 py-3 shadow-[0_1px_0_rgb(14_26_43/0.07)] sm:px-6 sm:py-4">
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-xl font-bold">{title}</DialogTitle>
            {subtitle && (
              <DialogDescription className="truncate text-xs text-muted-foreground">
                {subtitle}
              </DialogDescription>
            )}
          </div>
          {getDownloadUrl && (
            <Button
              size="sm"
              variant="outline"
              disabled={link.pending}
              onClick={() => link.open(getDownloadUrl, { download: true })}
            >
              <Download aria-hidden />
              {t('download')}
            </Button>
          )}
          <DialogClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label={t('close')}>
              <X aria-hidden />
            </Button>
          </DialogClose>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-3 sm:p-5">
          <ProblemMessage error={link.error} />
          {open && (
            <PdfFrame cacheKey={cacheKey} getUrl={getUrl} title={title} className="flex-1" />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
