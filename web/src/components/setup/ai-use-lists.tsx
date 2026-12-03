'use client';

import { AI_PERIODS, dateOfInstant, type AiExtraRequest, type AiPeriod } from '@coal/shared';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { Pill } from '@/components/status-badge';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatDate, formatUsd } from '@/lib/format';
import { useAiUsePeople } from '@/lib/queries';

/**
 * The lists behind the Assistant use page's buttons (docs/ai-use.md#the-admins-page): everyone's
 * use by name, and the requests already answered.
 */

const percentOf = (share: number) => Math.round(share * 100);

/** Everyone's use in a period, by name, most used first. */
export function PeopleDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations('setup.aiUse');
  const [period, setPeriod] = useState<AiPeriod>('month');
  const list = useAiUsePeople(period, true);
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-2xl grid-cols-[minmax(0,1fr)]">
        <DialogTitle className="text-xl font-bold">{t('peopleTitle')}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {t('peopleText')}
        </DialogDescription>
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
        <ProblemMessage error={list.error} />
        <ul className="well grid gap-1 p-2">
          {(list.data?.people ?? []).map((person) => (
            <li
              key={person.id}
              className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded-lg px-2.5 py-2 text-sm"
            >
              <span className="grid">
                <span className="font-semibold">{person.name}</span>
                <span className="text-xs text-muted-foreground">{person.roleName}</span>
              </span>
              <span className="text-right tabular-nums">
                <span className="font-semibold">{formatUsd(person.usedUsd)}</span>{' '}
                <span className="text-xs text-muted-foreground">
                  {person.limitUsd === null
                    ? t('noLimitShort')
                    : t('ofLimit', {
                        limit: formatUsd(person.limitUsd),
                        percent: percentOf(person.share ?? 0),
                      })}
                </span>
              </span>
            </li>
          ))}
          {list.data?.people.length === 0 && <li className="empty-note p-3">{t('nobody')}</li>}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

const STATUS_TONE = {
  approved: 'good',
  declined: 'bad',
  withdrawn: 'neutral',
  pending: 'waiting',
} as const;

/** The requests answered or withdrawn in the last 90 days. */
export function PastRequestsDialog({
  requests,
  onClose,
}: {
  requests: AiExtraRequest[];
  onClose: () => void;
}) {
  const t = useTranslations('setup.aiUse');
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogTitle className="text-xl font-bold">{t('pastTitle')}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {t('pastText')}
        </DialogDescription>
        <ul className="grid gap-2">
          {requests.map((request) => (
            <li key={request.id} className="well grid gap-1.5 p-3.5 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  {request.person.name}{' '}
                  <span className="font-normal text-muted-foreground">
                    {request.person.roleName}
                  </span>
                </span>
                <Pill tone={STATUS_TONE[request.status]}>
                  {request.status === 'approved' && request.grantedUsd !== null
                    ? t('given', { amount: formatUsd(request.grantedUsd) })
                    : t(`status.${request.status}`)}
                </Pill>
              </div>
              <p className="text-muted-foreground">{request.reason}</p>
              <p className="text-xs text-muted-foreground">
                {t('askedOn', { date: formatDate(dateOfInstant(new Date(request.createdAt))) })}
                {request.decidedAt &&
                  ` · ${t('answeredBy', {
                    name: request.decidedBy ?? '',
                    date: formatDate(dateOfInstant(new Date(request.decidedAt))),
                  })}`}
                {request.note && ` · “${request.note}”`}
              </p>
            </li>
          ))}
          {requests.length === 0 && <li className="empty-note p-3">{t('noPast')}</li>}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
