'use client';

import {
  passTheDay,
  sendFromPhone,
  type Phone,
  type PhoneMessage,
  type PhoneSendBody,
} from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CornerUpLeft, Forward, SendHorizontal, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useEffect, useRef, useState } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { WaBubble, WaText } from '@/components/whatsapp/bubble';
import { api } from '@/lib/api';
import { queryKeys, useMe, usePhone } from '@/lib/queries';

const timeOf = (at: string) =>
  new Date(at).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });

const wordsOf = (m: PhoneMessage | undefined) => m?.message?.body ?? m?.text ?? '';

/**
 * The made-up phone (docs/whatsapp.md#phase-1-build-it): my WhatsApp, as a page of COAL, so what
 * COAL sends can be seen and answered before there is a number.
 */
function MadeUpPhone() {
  const t = useTranslations('phone');
  const router = useRouter();
  const say = useSearchParams().get('say') ?? '';
  const me = useMe();
  const queryClient = useQueryClient();
  const phone = usePhone();
  const [text, setText] = useState(say);
  const [answering, setAnswering] = useState<PhoneMessage | null>(null);
  const [list, setList] = useState<PhoneMessage | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const put = (next: Phone) => queryClient.setQueryData(queryKeys.phone, next);
  const send = useMutation({
    mutationFn: (body: PhoneSendBody) => api(sendFromPhone, { body }),
    onSuccess: put,
  });
  const pass = useMutation({ mutationFn: () => api(passTheDay), onSuccess: put });

  const messages = phone.data?.messages ?? [];
  const last = messages.at(-1)?.id;
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [last, phone.data?.typing]);

  const tap = (messageId: string, buttonId: string) => {
    setList(null);
    send.mutate({ tap: { messageId, buttonId } });
  };
  const write = (forwarded: boolean) => {
    const words = text.trim();
    if (!words) return;
    send.mutate(
      { text: words, forwarded, ...(answering && !forwarded && { replyTo: answering.id }) },
      {
        onSuccess: () => {
          setText('');
          setAnswering(null);
        },
      },
    );
  };

  const name = (me.data?.name ?? '').split(' ')[0] ?? '';
  return (
    <div className="mx-auto grid w-full max-w-[60rem] content-start gap-5 px-4 pt-8 pb-16 sm:px-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <section
        aria-label={t('title', { name })}
        className="flex h-[min(46rem,80vh)] flex-col overflow-hidden rounded-[28px] bg-phone-ground shadow-float"
      >
        <header className="flex items-center gap-3 bg-phone-bar px-4 py-3 text-white">
          <span
            aria-hidden
            className="flex size-9 items-center justify-center rounded-full bg-white/20 font-heading text-sm font-bold"
          >
            {t('contact').slice(0, 1)}
          </span>
          <span className="grid leading-tight">
            <span className="text-[15px] font-semibold">{t('contact')}</span>
            <span className="text-xs text-white/80">
              {phone.data?.typing ? t('typing') : t('online')}
            </span>
          </span>
        </header>

        <div
          className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-4"
          aria-live="polite"
        >
          {phone.data && messages.length === 0 && (
            <p className="m-auto text-sm text-muted-foreground">{t('empty')}</p>
          )}
          {messages.map((m) => {
            const quoted = m.replyTo
              ? wordsOf(messages.find((x) => x.id === m.replyTo)).split('\n')[0]
              : '';
            const footer = (
              <span className="flex items-center justify-end gap-1 text-[11px] text-muted-foreground">
                {m.direction === 'out' && (
                  <button
                    type="button"
                    className="cursor-pointer rounded p-0.5 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30"
                    aria-label={t('reply')}
                    title={t('reply')}
                    onClick={() => setAnswering(m)}
                  >
                    <CornerUpLeft aria-hidden className="size-3" />
                  </button>
                )}
                {timeOf(m.at)}
              </span>
            );
            return m.message ? (
              <WaBubble
                key={m.id}
                message={m.message}
                footer={footer}
                onTap={(id) => tap(m.id, id)}
                onOpenList={() => setList(m)}
                onOpenLink={(path) => router.push(path)}
              />
            ) : (
              <div
                key={m.id}
                className="ml-auto grid w-fit max-w-[85%] gap-1 rounded-[10px] rounded-tr-[3px] bg-phone-mine px-2.5 py-2"
              >
                {m.forwarded && (
                  <span className="flex items-center gap-1 text-[11px] text-muted-foreground italic">
                    <Forward aria-hidden className="size-3" />
                    {t('forwarded')}
                  </span>
                )}
                {quoted && (
                  <span className="truncate rounded bg-black/5 px-2 py-1 text-xs text-muted-foreground">
                    {quoted.replace(/[*_~]/g, '')}
                  </span>
                )}
                <WaText text={m.text ?? ''} />
                {footer}
              </div>
            );
          })}
          <div ref={endRef} />
        </div>

        {answering && (
          <div className="flex items-center gap-2 bg-card/70 px-3 py-1.5 text-xs text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">
              {t('replying', { words: wordsOf(answering).replace(/[*_~]/g, '') })}
            </span>
            <button
              type="button"
              aria-label={t('stopReplying')}
              className="cursor-pointer rounded p-1 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30"
              onClick={() => setAnswering(null)}
            >
              <X aria-hidden className="size-3.5" />
            </button>
          </div>
        )}
        <form
          className="flex items-center gap-2 px-3 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            write(false);
          }}
        >
          <input
            aria-label={t('placeholder')}
            placeholder={t('placeholder')}
            value={text}
            maxLength={4096}
            onChange={(e) => setText(e.target.value)}
            className="h-11 min-w-0 flex-1 rounded-full bg-card px-4 text-[15px] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30"
          />
          <button
            type="submit"
            aria-label={t('send')}
            className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-phone-bar text-white transition-[filter,scale] duration-150 outline-none hover:brightness-125 focus-visible:ring-[3px] focus-visible:ring-ring/30 active:scale-95"
          >
            <SendHorizontal aria-hidden className="size-5" />
          </button>
        </form>
      </section>

      <aside className="surface grid h-fit gap-4 p-5">
        <div className="grid gap-1">
          <h1 className="section-title">{t('title', { name })}</h1>
          <p className="text-sm text-muted-foreground">{t('note')}</p>
        </div>
        <ProblemMessage error={phone.error ?? send.error ?? pass.error} />
        {phone.data &&
          (phone.data.linked ? (
            <div className="grid justify-items-start gap-3">
              <p className="text-sm">
                {phone.data.windowOpen ? t('windowOpen') : t('windowClosed')}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={pass.isPending || !phone.data.windowOpen}
                  onClick={() => pass.mutate()}
                >
                  {t('passDay')}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={send.isPending || !text.trim()}
                  onClick={() => write(true)}
                >
                  {t('sendForwarded')}
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid justify-items-start gap-3">
              <p className="text-sm">{t('notLinked')}</p>
              <Button asChild variant="secondary" size="sm">
                <Link href="/profile">{t('toProfile')}</Link>
              </Button>
            </div>
          ))}
      </aside>

      <Dialog open={list !== null} onOpenChange={(open) => !open && setList(null)}>
        <DialogContent className="gap-3 p-4">
          <DialogTitle className="text-lg font-bold">
            {list?.message?.type === 'list' ? list.message.button : t('openList')}
          </DialogTitle>
          <DialogDescription className="sr-only">{wordsOf(list ?? undefined)}</DialogDescription>
          <ul className="grid">
            {list?.message?.type === 'list' &&
              list.message.rows.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    className="grid w-full cursor-pointer gap-0.5 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/30"
                    onClick={() => tap(list.id, r.id)}
                  >
                    <span className="text-[15px]">{r.title}</span>
                    {r.text && <span className="text-xs text-muted-foreground">{r.text}</span>}
                  </button>
                </li>
              ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function PhonePage() {
  return (
    <Suspense>
      <MadeUpPhone />
    </Suspense>
  );
}
