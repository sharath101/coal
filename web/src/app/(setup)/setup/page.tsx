'use client';

import { useTranslations } from 'next-intl';

/** Where the admin starts: what can be set up in COAL, one card for each. */
export default function SetupPage() {
  const t = useTranslations('setup');
  return (
    <div className="mx-auto grid w-full max-w-[60rem] content-start gap-6 px-4 pt-8 pb-16 sm:px-8 sm:pt-10">
      <div className="grid gap-2">
        <h1 className="page-title">{t('title')}</h1>
        <p className="max-w-[60ch] text-base text-muted-foreground">{t('intro')}</p>
      </div>
      <p className="empty-note">{t('nothingYet')}</p>
    </div>
  );
}
