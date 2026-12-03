'use client';

import { AI_PERIODS, dateOfInstant, type AiExtraRequest, type AiPeriod } from '@coal/shared';
import { ArrowLeft, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ProblemMessage } from '@/components/problem-message';
import {
  DecideDialog,
  LimitsDialog,
  bodyOf,
  useLimitSummary,
  useSaveLimits,
  type LimitsTarget,
} from '@/components/setup/ai-use-dialogs';
import { PastRequestsDialog, PeopleDialog } from '@/components/setup/ai-use-lists';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatDate, formatUsd } from '@/lib/format';
import { useAiUseSetup } from '@/lib/queries';

/**
 * Assistant use (docs/ai-use.md#the-admins-page): the requests for more that wait for an answer,
 * each person's limits, and what has been used. The admin sees amounts and names, never what
 * anyone asked the assistant.
 */
export default function AssistantUsePage() {
  const t = useTranslations('setup.aiUse');
  const tPeople = useTranslations('setup.aiUse.people');
  const setup = useAiUseSetup();
  const summary = useLimitSummary();
  const [editing, setEditing] = useState<LimitsTarget | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<{ request: AiExtraRequest; approve: boolean } | null>(
    null,
  );
  const [period, setPeriod] = useState<AiPeriod>('month');
  const [showing, setShowing] = useState<'people' | 'past' | null>(null);
  const remove = useSaveLimits(() => setRemoving(null));

  const data = setup.data;
  const totals = data?.periods.find((p) => p.period === period);
  const removingName = data?.roles.find((r) => r.key === removing)?.name ?? '';

  return (
    <div className="mx-auto grid w-full max-w-[60rem] grid-cols-[minmax(0,1fr)] content-start gap-6 px-4 pt-8 pb-16 sm:px-8 sm:pt-10">
      <div className="grid gap-3">
        <Link
          href="/setup"
          className="flex w-fit items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground transition-colors duration-200 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30"
        >
          <ArrowLeft aria-hidden className="size-4" />
          {t('back')}
        </Link>
        <div className="grid gap-2">
          <h1 className="page-title">{t('title')}</h1>
          <p className="max-w-[62ch] text-base text-muted-foreground">{t('intro')}</p>
        </div>
      </div>

      <ProblemMessage error={setup.error} />

      {data && data.waiting.length > 0 && (
        <section className="surface grid gap-4 p-5 sm:p-6" aria-labelledby="waiting-title">
          <h2 id="waiting-title" className="section-title">
            {t('waitingTitle', { count: data.waiting.length })}
          </h2>
          <ul className="grid gap-3">
            {data.waiting.map((request) => (
              <li key={request.id} className="well grid gap-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="grid gap-0.5">
                    <span className="font-semibold">
                      {request.person.name}{' '}
                      <span className="font-normal text-muted-foreground">
                        {request.person.roleName}
                      </span>
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {t('requestLine', {
                        period: t(`periodTab.${request.period}`),
                        used: formatUsd(request.usedUsd),
                        limit:
                          request.limitUsd === null ? t('noLimit') : formatUsd(request.limitUsd),
                        date: formatDate(dateOfInstant(new Date(request.createdAt))),
                      })}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => setDeciding({ request, approve: true })}>
                      {t('approve')}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setDeciding({ request, approve: false })}
                    >
                      {t('decline')}
                    </Button>
                  </div>
                </div>
                <p className="inlay px-3.5 py-2.5 text-sm">{request.reason}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data && (
        <section className="surface grid gap-4 p-5 sm:p-6" aria-labelledby="limits-title">
          <div className="grid gap-1">
            <h2 id="limits-title" className="section-title">
              {t('limitsTitle')}
            </h2>
            <p className="text-sm text-muted-foreground">{t('limitsIntro')}</p>
          </div>
          <ul className="well grid gap-1 p-2">
            <li className="flex flex-wrap items-center justify-between gap-3 rounded-lg px-2.5 py-2">
              <span className="grid">
                <span className="font-semibold">{t('everyone')}</span>
                <span className="text-sm text-muted-foreground">{summary(data.everyone)}</span>
              </span>
              <Button size="sm" variant="outline" onClick={() => setEditing({ kind: 'everyone' })}>
                {t('change')}
              </Button>
            </li>
            {data.roles.map((role) => (
              <li
                key={role.key}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg px-2.5 py-2"
              >
                <span className="grid">
                  <span className="font-semibold">
                    {role.name}{' '}
                    <span className="text-xs font-normal text-muted-foreground">
                      {tPeople('count', { count: role.people })}
                    </span>
                  </span>
                  <span className="text-sm text-muted-foreground">{summary(role.limits)}</span>
                </span>
                <span className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEditing({ kind: 'role', key: role.key })}
                  >
                    {t('change')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setRemoving(role.key)}>
                    {t('remove')}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          <Button
            variant="secondary"
            className="justify-self-start"
            disabled={data.roles.length >= data.roleOptions.length}
            onClick={() => setEditing({ kind: 'new' })}
          >
            <Plus aria-hidden />
            {t('addRole')}
          </Button>
        </section>
      )}

      {data && totals && (
        <section
          className="surface grid grid-cols-[minmax(0,1fr)] gap-4 p-5 sm:p-6"
          aria-labelledby="used-title"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="used-title" className="section-title">
              {t('usedTitle')}
            </h2>
            <Tabs
              className="max-w-full min-w-0"
              value={period}
              onValueChange={(value) => setPeriod(value as AiPeriod)}
            >
              <TabsList>
                {AI_PERIODS.map((p) => (
                  <TabsTrigger key={p} value={p}>
                    {t(`periodTab.${p}`)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
          <div className="grid gap-1">
            <p className="font-heading text-3xl font-bold tabular-nums">
              {formatUsd(totals.usedUsd)}
            </p>
            <p className="text-sm text-muted-foreground">
              {totals.figureUsd === null
                ? t('figureNone')
                : t('figure', { figure: formatUsd(totals.figureUsd) })}
            </p>
          </div>
          <div className="well grid gap-1 p-2">
            <h3 className="group-label px-2.5 pt-1">{t('byRole')}</h3>
            <ul className="grid">
              {totals.byRole.map((role) => (
                <li
                  key={role.key}
                  className="flex items-baseline justify-between gap-3 rounded-lg px-2.5 py-1.5 text-sm"
                >
                  <span>
                    {role.name}{' '}
                    <span className="text-xs text-muted-foreground">
                      {tPeople('count', { count: role.people })}
                    </span>
                  </span>
                  <span className="font-semibold tabular-nums">{formatUsd(role.usedUsd)}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setShowing('people')}>
              {t('seeEveryone')}
            </Button>
            <Button variant="ghost" onClick={() => setShowing('past')}>
              {t('pastRequests', { count: data.decided.length })}
            </Button>
          </div>
        </section>
      )}

      {data && editing && (
        <LimitsDialog setup={data} target={editing} onClose={() => setEditing(null)} />
      )}
      {deciding && (
        <DecideDialog
          request={deciding.request}
          approve={deciding.approve}
          onClose={() => setDeciding(null)}
        />
      )}
      {showing === 'people' && <PeopleDialog onClose={() => setShowing(null)} />}
      {showing === 'past' && data && (
        <PastRequestsDialog requests={data.decided} onClose={() => setShowing(null)} />
      )}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t('removeTitle', { role: removingName })}
        text={t('removeText')}
        confirmLabel={t('removeConfirm')}
        pending={remove.isPending}
        error={remove.error}
        onConfirm={() => {
          if (!data || !removing) return;
          const body = bodyOf(data);
          body.roles = body.roles.filter((role) => role.roleKey !== removing);
          remove.mutate(body);
        }}
      />
    </div>
  );
}
