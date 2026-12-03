'use client';

import {
  ASK_AT,
  askForMoreAi,
  dateOfInstant,
  withdrawAiRequest,
  type MyAiPeriod,
  type MyAiUse,
} from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { queryKeys, useMyAiUse } from '@/lib/queries';
import { cn } from '@/lib/utils';

/**
 * How much of the assistant I have used (docs/ai-use.md#what-people-see): a ring in the top bar for
 * the limit nearest its end, and, pressed, each limit with when it starts again and a way to ask
 * the admin for more. Shares only, never money.
 */

type Level = 'calm' | 'near' | 'reached';
const levelOf = (share: number): Level =>
  share >= 1 ? 'reached' : share >= ASK_AT ? 'near' : 'calm';
const percent = (share: number) => Math.min(100, Math.round(share * 100));

const LEVEL_TEXT: Record<Level, string> = {
  calm: 'text-primary',
  near: 'text-warning-foreground',
  reached: 'text-bad-foreground',
};
const LEVEL_FILL: Record<Level, string> = {
  calm: 'bg-primary',
  near: 'bg-warning-foreground',
  reached: 'bg-bad-foreground',
};

function Ring({ share }: { share: number }) {
  const r = 7.5;
  const length = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 20 20" className="size-5 -rotate-90" aria-hidden>
      <circle
        cx="10"
        cy="10"
        r={r}
        fill="none"
        strokeWidth="2.5"
        className="stroke-foreground/10"
      />
      <circle
        cx="10"
        cy="10"
        r={r}
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        stroke="currentColor"
        strokeDasharray={length}
        strokeDashoffset={length * (1 - Math.min(1, share))}
        className="transition-[stroke-dashoffset] duration-500 ease-out-soft"
      />
    </svg>
  );
}

/** "Starts again tomorrow", or on the day it does. */
function useStartsAgain() {
  const t = useTranslations('aiUse');
  return (p: Pick<MyAiPeriod, 'period' | 'resetsOn'>) =>
    p.period === 'day' ? t('startsTomorrow') : t('startsOn', { date: formatDate(p.resetsOn) });
}

function PeriodRow({ period }: { period: MyAiPeriod }) {
  const t = useTranslations('aiUse');
  const startsAgain = useStartsAgain();
  const level = levelOf(period.share);
  return (
    <li className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-semibold">{t(`period.${period.period}`)}</span>
        <span className={cn('font-semibold tabular-nums', level !== 'calm' && LEVEL_TEXT[level])}>
          {t('used', { percent: percent(period.share) })}
        </span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-secondary"
        role="progressbar"
        aria-label={t(`period.${period.period}`)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent(period.share)}
      >
        <div
          className={cn('h-full rounded-full transition-[width] duration-500', LEVEL_FILL[level])}
          style={{ width: `${percent(period.share)}%` }}
        />
      </div>
      <span className="text-xs text-muted-foreground">{startsAgain(period)}</span>
    </li>
  );
}

/** Asking the admin for more: a few words why. The button that names the act is the yes (P107). */
export function AskForMoreDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('aiUse.ask');
  const tConfirm = useTranslations('confirm');
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const id = useId();
  const ask = useMutation({
    mutationFn: () => api(askForMoreAi, { body: { reason: reason.trim() } }),
    onSuccess: (use) => {
      queryClient.setQueryData(queryKeys.aiUse, use);
      setReason('');
      onOpenChange(false);
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) ask.reset();
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogTitle className="text-xl font-bold">{t('title')}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t('text')}</DialogDescription>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            ask.mutate();
          }}
        >
          <div className="grid gap-1.5">
            <label htmlFor={id} className="text-sm font-semibold">
              {t('reason')}
            </label>
            <Textarea
              id={id}
              value={reason}
              maxLength={300}
              rows={3}
              placeholder={t('placeholder')}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <ProblemMessage error={ask.error} />
          <div className="flex gap-2">
            <Button type="submit" disabled={ask.isPending || reason.trim().length < 3}>
              {t('send')}
            </Button>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {tConfirm('cancel')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** What a person can do about their limit now: ask, or see that they have asked and withdraw it. */
export function AskForMore({ use, onAsk }: { use: MyAiUse; onAsk: () => void }) {
  const t = useTranslations('aiUse');
  const queryClient = useQueryClient();
  const withdraw = useMutation({
    mutationFn: (id: string) => api(withdrawAiRequest, { params: { id } }),
    onSuccess: (next) => queryClient.setQueryData(queryKeys.aiUse, next),
  });
  if (use.waiting) {
    return (
      <div className="grid gap-2">
        <p className="text-sm text-muted-foreground">
          {t('waiting', { date: formatDate(dateOfInstant(new Date(use.waiting.createdAt))) })}
        </p>
        <ProblemMessage error={withdraw.error} />
        <Button
          size="sm"
          variant="secondary"
          className="justify-self-start"
          disabled={withdraw.isPending}
          onClick={() => withdraw.mutate(use.waiting!.id)}
        >
          {t('withdraw')}
        </Button>
      </div>
    );
  }
  if (!use.mayAsk) return null;
  return (
    <Button size="sm" className="justify-self-start" onClick={onAsk}>
      {t('askForMore')}
    </Button>
  );
}

/** The sentence for a used limit: "You've used today's assistant allowance. It starts again tomorrow." */
export function useBlockedText() {
  const t = useTranslations('aiUse');
  const startsAgain = useStartsAgain();
  return (use: MyAiUse): string | null => {
    const blocked = use.periods.find((p) => p.period === use.blockedBy);
    if (!blocked) return null;
    return `${t(`blocked.${blocked.period}`)} ${startsAgain(blocked)}.`;
  };
}

/** In the chat, in place of the box to write in, once a limit is used. */
export function AiUseBlockedNotice({ use }: { use: MyAiUse }) {
  const [asking, setAsking] = useState(false);
  const blockedText = useBlockedText();
  return (
    <div className="well grid gap-3 p-4" role="status">
      <p className="text-sm font-semibold">{blockedText(use)}</p>
      <AskForMore use={use} onAsk={() => setAsking(true)} />
      <AskForMoreDialog open={asking} onOpenChange={setAsking} />
    </div>
  );
}

export function AiUseMeter() {
  const t = useTranslations('aiUse');
  const use = useMyAiUse();
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const blockedText = useBlockedText();
  const data = use.data;
  // No limits: nothing to show.
  if (!data || data.periods.length === 0) return null;
  const closest = data.periods.find((p) => p.period === data.closest) ?? data.periods[0]!;
  const level = levelOf(closest.share);
  const label = t('meter', { percent: percent(closest.share) });
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className={cn('gap-1.5 px-2 tabular-nums', LEVEL_TEXT[level])}
            title={t('title')}
            aria-label={label}
          >
            <Ring share={closest.share} />
            <span className="hidden text-xs font-semibold sm:inline">
              {t('percent', { percent: percent(closest.share) })}
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent className="grid gap-4 p-4">
          <div className="grid gap-0.5">
            <h2 className="text-sm font-semibold">{t('title')}</h2>
            <p className="text-xs text-muted-foreground">{t('intro')}</p>
          </div>
          <ul className="grid gap-4">
            {data.periods.map((period) => (
              <PeriodRow key={period.period} period={period} />
            ))}
          </ul>
          {data.blockedBy && <p className="text-sm font-semibold">{blockedText(data)}</p>}
          <AskForMore
            use={data}
            onAsk={() => {
              setOpen(false);
              setAsking(true);
            }}
          />
        </PopoverContent>
      </Popover>
      <AskForMoreDialog open={asking} onOpenChange={setAsking} />
    </>
  );
}
