'use client';

import { ArrowRight, LayoutDashboard } from 'lucide-react';
import Link from 'next/link';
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
      <Link href="/setup/dashboards" className="surface-link group flex items-center gap-4 p-5">
        <span
          aria-hidden
          className="flex size-11 shrink-0 items-center justify-center rounded-[13px] bg-info text-info-foreground"
        >
          <LayoutDashboard className="size-5" />
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="font-heading text-base font-bold">{t('dashboards.title')}</span>
          <span className="text-sm text-muted-foreground">{t('dashboards.card')}</span>
        </span>
        <ArrowRight
          aria-hidden
          className="size-5 shrink-0 -translate-x-1.5 text-primary opacity-0 transition-[opacity,translate] duration-300 ease-out-soft group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100"
        />
      </Link>
    </div>
  );
}
