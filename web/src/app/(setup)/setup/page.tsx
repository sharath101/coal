'use client';

import {
  ArrowRight,
  DraftingCompass,
  Gauge,
  LayoutDashboard,
  MessageCircle,
  Route,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Pill } from '@/components/status-badge';
import { useAiUseSetup } from '@/lib/queries';

const ARROW =
  'size-5 shrink-0 -translate-x-1.5 text-primary opacity-0 transition-[opacity,translate] duration-300 ease-out-soft group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100';

function SetupCard({
  href,
  icon,
  title,
  text,
  badge,
}: {
  href: string;
  icon: ReactNode;
  title: string;
  text: string;
  badge?: string;
}) {
  return (
    <Link href={href} className="surface-link group flex items-center gap-4 p-5">
      <span
        aria-hidden
        className="flex size-11 shrink-0 items-center justify-center rounded-[13px] bg-info text-info-foreground"
      >
        {icon}
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex flex-wrap items-center gap-2 font-heading text-base font-bold">
          {title}
          {badge && <Pill tone="waiting">{badge}</Pill>}
        </span>
        <span className="text-sm text-muted-foreground">{text}</span>
      </span>
      <ArrowRight aria-hidden className={ARROW} />
    </Link>
  );
}

/** Where the admin starts: what can be set up in COAL, one card for each. */
export default function SetupPage() {
  const t = useTranslations('setup');
  const aiUse = useAiUseSetup();
  const waiting = aiUse.data?.waiting.length ?? 0;
  return (
    <div className="mx-auto grid w-full max-w-[60rem] content-start gap-6 px-4 pt-8 pb-16 sm:px-8 sm:pt-10">
      <div className="grid gap-2">
        <h1 className="page-title">{t('title')}</h1>
        <p className="max-w-[60ch] text-base text-muted-foreground">{t('intro')}</p>
      </div>
      <div className="grid gap-3">
        <SetupCard
          href="/setup/dashboards"
          icon={<LayoutDashboard className="size-5" />}
          title={t('dashboards.title')}
          text={t('dashboards.card')}
        />
        <SetupCard
          href="/setup/route"
          icon={<Route className="size-5" />}
          title={t('route.title')}
          text={t('route.card')}
        />
        <SetupCard
          href="/setup/whatsapp"
          icon={<MessageCircle className="size-5" />}
          title={t('whatsapp.title')}
          text={t('whatsapp.card')}
        />
        <SetupCard
          href="/setup/assistant"
          icon={<Gauge className="size-5" />}
          title={t('aiUse.title')}
          text={t('aiUse.card')}
          {...(waiting > 0 && { badge: t('aiUse.waitingBadge', { count: waiting }) })}
        />
        <SetupCard
          href="/setup/parts"
          icon={<DraftingCompass className="size-5" />}
          title={t('parts.title')}
          text={t('parts.card')}
        />
      </div>
    </div>
  );
}
