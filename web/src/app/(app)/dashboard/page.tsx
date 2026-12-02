'use client';

import { ArrowRight, FileText } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Suspense } from 'react';
import { DashboardGreeting } from '@/components/widgets/dashboard-greeting';
import { DashboardWidgets } from '@/components/widgets/dashboard-widgets';
import { useMe } from '@/lib/queries';
import { canManageDocuments } from '@/lib/roles';

/**
 * The Dashboard answers three questions, in this order (docs/dashboard.md): the widgets of my
 * layout, grouped under What needs me now?, What's coming? and How are we doing?
 */
export default function DashboardPage() {
  const t = useTranslations('dashboard');
  const { data: me } = useMe();
  if (!me) return null;

  return (
    <div className="mx-auto grid w-full max-w-[76rem] gap-8 px-4 pt-8 pb-16 sm:px-8 sm:pt-10">
      <DashboardGreeting name={me.name} />
      {canManageDocuments(me.role.key) && (
        <Link
          href="/documents"
          className="group flex items-center gap-4 rounded-card bg-card p-5 shadow-card transition-[box-shadow,translate] duration-300 ease-out-soft outline-none hover:-translate-y-0.5 hover:shadow-card-hover focus-visible:ring-[3px] focus-visible:ring-ring/30"
        >
          <span
            aria-hidden
            className="flex size-11 shrink-0 items-center justify-center rounded-[13px] bg-info text-info-foreground"
          >
            <FileText className="size-5" />
          </span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="font-heading text-base font-bold">{t('documentsTitle')}</span>
            <span className="text-sm text-muted-foreground">{t('documentsText')}</span>
          </span>
          <ArrowRight
            aria-hidden
            className="size-5 shrink-0 -translate-x-1.5 text-primary opacity-0 transition-[opacity,translate] duration-300 ease-out-soft group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100"
          />
        </Link>
      )}
      <Suspense fallback={null}>
        <DashboardWidgets />
      </Suspense>
    </div>
  );
}
