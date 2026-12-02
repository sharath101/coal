'use client';

import { updateDashboard, type DashboardView } from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DashboardViewDialog, useCardName, useNarrowing } from '@/components/dashboard-view-dialog';
import { ProblemMessage } from '@/components/problem-message';
import { Pill } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { queryKeys, useDashboardSetup } from '@/lib/queries';

/**
 * The Dashboards page (docs/dashboard-views.md#the-dashboards-page): each Dashboard with who gets
 * it and its cards in order. The admin changes one, adds one, or takes one off the list. It shows
 * how the pages are arranged, never what is on them: the admin sees none of the work.
 */
export default function DashboardsPage() {
  const t = useTranslations('setup.dashboards');
  const tConfirm = useTranslations('confirm.dashboardView');
  const queryClient = useQueryClient();
  const setup = useDashboardSetup();
  const cardName = useCardName();
  const narrowing = useNarrowing();
  /** The view being changed; `'new'` while one is being added. */
  const [editing, setEditing] = useState<DashboardView | 'new' | null>(null);
  const [puttingBack, setPuttingBack] = useState<DashboardView | null>(null);

  const putBack = useMutation({
    mutationFn: (view: DashboardView) =>
      api(updateDashboard, { params: { id: view.id }, body: { retired: false } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.dashboards });
      setPuttingBack(null);
    },
  });

  const data = setup.data;
  const roleName = (key: string) => data?.roles.find((r) => r.key === key)?.name ?? key;
  const views = (data?.views ?? []).filter((v) => !v.retired);
  const removed = (data?.views ?? []).filter((v) => v.retired);

  return (
    <div className="mx-auto grid w-full max-w-[60rem] content-start gap-6 px-4 pt-8 pb-16 sm:px-8 sm:pt-10">
      <div className="grid gap-3">
        <Link
          href="/setup"
          className="flex w-fit items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground transition-colors duration-200 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30"
        >
          <ArrowLeft aria-hidden className="size-4" />
          {t('back')}
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="grid gap-2">
            <h1 className="page-title">{t('title')}</h1>
            <p className="max-w-[62ch] text-base text-muted-foreground">{t('intro')}</p>
          </div>
          <Button onClick={() => setEditing('new')} disabled={!data}>
            <Plus aria-hidden />
            {t('add')}
          </Button>
        </div>
      </div>

      <ProblemMessage error={setup.error} />
      <ul className="grid gap-4">
        {views.map((view) => (
          <li key={view.id} className="surface grid gap-4 p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="grid gap-1.5">
                <h2 className="section-title flex flex-wrap items-center gap-2">
                  {view.name}
                  {view.isDefault && <Pill tone="active">{t('default')}</Pill>}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {view.roles.length === 0
                    ? t('nobody')
                    : t(view.isDefault ? 'forEveryoneElse' : 'for', {
                        roles: view.roles.map(roleName).join(', '),
                        people: view.people,
                      })}
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={() => setEditing(view)}>
                {t('change')}
              </Button>
            </div>
            <div className="well grid gap-2 p-3.5">
              <h3 className="group-label">{t('cards')}</h3>
              <ol className="flex flex-wrap gap-1.5">
                {view.cards.map((card, index) => (
                  <li
                    key={card.id}
                    className="inlay flex h-8 items-center gap-2 px-3 text-[13px] font-medium"
                  >
                    <span className="text-xs text-muted-foreground">{index + 1}</span>
                    {cardName(card)}
                    <span className="text-xs font-normal text-muted-foreground">
                      {[...narrowing(card), t(`size.${card.size}`)].join(' · ')}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </li>
        ))}
      </ul>

      {removed.length > 0 && (
        <section className="grid gap-2 text-sm">
          <h2 className="section-title">{t('removedTitle')}</h2>
          <p className="text-muted-foreground">{t('removedNote')}</p>
          <ul className="grid gap-2">
            {removed.map((view) => (
              <li key={view.id} className="surface flex items-center justify-between gap-3 p-4">
                <span className="font-medium">{view.name}</span>
                <Button variant="outline" size="sm" onClick={() => setPuttingBack(view)}>
                  {t('putBack')}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {editing && data && (
        <DashboardViewDialog
          view={editing === 'new' ? null : editing}
          setup={data}
          onClose={() => setEditing(null)}
        />
      )}
      <ConfirmDialog
        open={puttingBack !== null}
        onOpenChange={(open) => !open && setPuttingBack(null)}
        title={tConfirm('putBackTitle', { name: puttingBack?.name ?? '' })}
        text={tConfirm('putBackText')}
        confirmLabel={tConfirm('putBackYes')}
        pending={putBack.isPending}
        error={putBack.error}
        onConfirm={() => puttingBack && putBack.mutate(puttingBack)}
      />
    </div>
  );
}
