'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { ProblemMessage } from '@/components/problem-message';
import { cn } from '@/lib/utils';

/**
 * A PDF shown in the page. A short-lived link is fetched and the PDF shown as a local file with its
 * own type, because storage links ask the browser to download (the same way a document's PDF is
 * opened). It fills the box it is put in: give it a height, or `flex-1` in a column.
 */
export function PdfFrame({
  cacheKey,
  getUrl,
  title,
  className,
}: {
  /** One PDF, one key: the same version is fetched once. */
  cacheKey: string;
  getUrl: () => Promise<string | null>;
  title: string;
  className?: string;
}) {
  const t = useTranslations('pdf');
  const pdf = useQuery({
    queryKey: ['pdf-preview', cacheKey],
    queryFn: async () => {
      const url = await getUrl();
      if (!url) return null;
      const response = await fetch(url);
      if (!response.ok) return url;
      return URL.createObjectURL(new Blob([await response.blob()], { type: 'application/pdf' }));
    },
    staleTime: Infinity,
  });
  if (pdf.isPending) return <p className="empty-note">{t('loading')}</p>;
  if (!pdf.data) {
    return pdf.error ? (
      <ProblemMessage error={pdf.error} />
    ) : (
      <p className="empty-note">{t('none')}</p>
    );
  }
  return (
    <div className={cn('surface min-h-96 overflow-hidden', className)}>
      <iframe src={pdf.data} title={title} className="block size-full min-h-96" />
    </div>
  );
}
