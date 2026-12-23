'use client';

import {
  confirmWhatsAppLink,
  dateOfInstant,
  endWhatsAppLink,
  startWhatsAppLink,
  updateMyWhatsApp,
  type EndpointOutput,
  type MyWhatsApp,
  type UpdateMyWhatsAppBody,
} from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { z } from 'zod';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { api } from '@/lib/api';
import { formatDate, todayIst } from '@/lib/format';
import { queryKeys, useMyWhatsApp } from '@/lib/queries';

type Started = EndpointOutput<typeof startWhatsAppLink>;

/** My phone on WhatsApp (docs/whatsapp.md#linking-a-phone): whether one is linked, and what it gets. */
export function MyPhone() {
  const t = useTranslations('profile.whatsapp');
  const { data: me } = useMyWhatsApp();
  const [open, setOpen] = useState(false);
  if (!me?.available) return null;
  const linked = me.state === 'linked';
  const paused = me.pausedUntil !== null && me.pausedUntil > todayIst();
  return (
    <section className="surface mt-4 grid justify-items-start gap-3 p-5" aria-labelledby="whatsapp">
      <div className="grid gap-1">
        <h2 id="whatsapp" className="text-base font-bold">
          {t('title')}
        </h2>
        <p className="text-sm text-muted-foreground">
          {!linked
            ? t('none')
            : paused
              ? t('paused', { date: formatDate(me.pausedUntil as string) })
              : me.choice === 'fewer'
                ? t('linkedFewer')
                : t('linked', { date: formatDate(dateOfInstant(new Date(me.linkedAt as string))) })}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant={linked ? 'outline' : 'default'} onClick={() => setOpen(true)}>
          {linked ? t('manage') : t('link')}
        </Button>
        {me.madeUp && linked && (
          <Button asChild variant="ghost">
            <Link href="/phone">{t('openPhone')}</Link>
          </Button>
        )}
      </div>
      {open &&
        (linked ? (
          <ManageDialog me={me} onClose={() => setOpen(false)} />
        ) : (
          <LinkDialog me={me} onClose={() => setOpen(false)} />
        ))}
    </section>
  );
}

/** What will be sent and what Meta can see, then the code, then the yes: one thing at a time. */
function LinkDialog({ me, onClose }: { me: MyWhatsApp; onClose: () => void }) {
  const t = useTranslations('profile.whatsapp');
  const queryClient = useQueryClient();
  const [started, setStarted] = useState<Started | null>(null);
  const start = useMutation({
    mutationFn: () => api(startWhatsAppLink),
    onSuccess: (next) => {
      setStarted(next);
      void queryClient.invalidateQueries({ queryKey: queryKeys.whatsapp });
    },
  });
  const confirm = useMutation({
    mutationFn: () => api(confirmWhatsAppLink),
    onSuccess: (next) => {
      queryClient.setQueryData(queryKeys.whatsapp, next);
      onClose();
    },
  });

  const answered = me.state === 'answered';
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        {answered ? (
          <>
            <DialogTitle className="text-xl font-bold">{t('answeredTitle')}</DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              {me.phone ? t('answeredPhone', { digits: me.phone }) : t('answeredText')}
            </DialogDescription>
            <ProblemMessage error={confirm.error} />
            <div className="flex gap-2">
              <Button disabled={confirm.isPending} onClick={() => confirm.mutate()}>
                {t('yes')}
              </Button>
              <Button variant="ghost" onClick={onClose}>
                {t('close')}
              </Button>
            </div>
          </>
        ) : started ? (
          <>
            <DialogTitle className="text-xl font-bold">{t('sendTitle')}</DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              {t('sendText', { number: me.number ?? '' })}
            </DialogDescription>
            <p className="well p-4 text-center font-heading text-2xl font-bold tracking-widest">
              {started.text}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button asChild>
                {/* A new tab, so this box stays here for the yes. */}
                <a href={started.opens} target="_blank" rel="noreferrer">
                  {t('openWhatsApp')}
                </a>
              </Button>
              <span role="status" className="text-sm text-muted-foreground">
                {t('waiting')}
              </span>
            </div>
          </>
        ) : (
          <>
            <DialogTitle className="text-xl font-bold">{t('linkTitle')}</DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              {t('linkText')}
            </DialogDescription>
            <p className="well p-4 text-sm">{t(`detail.${me.detail}`)}</p>
            {me.madeUp && <p className="text-sm text-muted-foreground">{t('madeUpNote')}</p>}
            <ProblemMessage error={start.error} />
            <div className="flex gap-2">
              <Button disabled={start.isPending} onClick={() => start.mutate()}>
                {t('makeCode')}
              </Button>
              <Button variant="ghost" onClick={onClose}>
                {t('close')}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ManageDialog({ me, onClose }: { me: MyWhatsApp; onClose: () => void }) {
  const t = useTranslations('profile.whatsapp');
  const queryClient = useQueryClient();
  const [unlinking, setUnlinking] = useState(false);
  const put = (next: MyWhatsApp) => queryClient.setQueryData(queryKeys.whatsapp, next);
  const change = useMutation({
    mutationFn: (body: z.infer<typeof UpdateMyWhatsAppBody>) => api(updateMyWhatsApp, { body }),
    onSuccess: put,
  });
  const end = useMutation({
    mutationFn: () => api(endWhatsAppLink),
    onSuccess: (next) => {
      put(next);
      onClose();
    },
  });
  const paused = me.pausedUntil !== null && me.pausedUntil > todayIst();
  if (unlinking) {
    return (
      <ConfirmDialog
        open
        destructive
        onOpenChange={(open) => !open && setUnlinking(false)}
        title={t('unlinkTitle')}
        text={t('unlinkText')}
        confirmLabel={t('unlinkYes')}
        pending={end.isPending}
        error={end.error}
        onConfirm={() => end.mutate()}
      />
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle className="text-xl font-bold">{t('manageTitle')}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {t(`detail.${me.detail}`)}
        </DialogDescription>
        {paused ? (
          <div className="well grid justify-items-start gap-3 p-4 text-sm">
            {t('paused', { date: formatDate(me.pausedUntil as string) })}
            <Button
              size="sm"
              disabled={change.isPending}
              onClick={() => change.mutate({ pausedUntil: null })}
            >
              {t('resume')}
            </Button>
          </div>
        ) : (
          <fieldset className="well grid gap-2.5 p-4">
            <legend className="sr-only">{t('manageTitle')}</legend>
            {(['all', 'fewer'] as const).map((choice) => (
              <label key={choice} className="flex items-center gap-2.5 text-sm">
                <input
                  type="radio"
                  name="whatsapp-choice"
                  className="size-4"
                  checked={me.choice === choice}
                  disabled={change.isPending}
                  onChange={() => change.mutate({ choice })}
                />
                {t(choice === 'all' ? 'getAll' : 'getFewer')}
              </label>
            ))}
          </fieldset>
        )}
        <ProblemMessage error={change.error} />
        <div className="flex flex-wrap gap-2">
          <Button onClick={onClose}>{t('close')}</Button>
          <Button variant="ghost" onClick={() => setUnlinking(true)}>
            {t('unlink')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
