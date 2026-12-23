'use client';

import {
  messagesPerDay,
  putWhatsAppSetup,
  SETTABLE_TOPICS,
  type SettableTopic,
  type WhatsAppSettings,
  type WhatsAppSetup,
  type WhatsAppSummary,
} from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ProblemMessage } from '@/components/problem-message';
import {
  LimitsBox,
  SummaryDialog,
  TopicDialog,
  useWhenWords,
} from '@/components/setup/whatsapp-dialogs';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { queryKeys, useWhatsAppSetup } from '@/lib/queries';
import { cn } from '@/lib/utils';

type Open =
  | { box: 'summary'; summary: WhatsAppSummary | null }
  | { box: 'remove'; summary: WhatsAppSummary }
  | { box: 'topic'; topic: SettableTopic }
  | { box: 'limits' };

function Section({
  id,
  title,
  text,
  children,
}: {
  id: string;
  title: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <section className="surface grid gap-4 p-5 sm:p-6" aria-labelledby={id}>
      <div className="grid gap-1">
        <h2 id={id} className="section-title">
          {title}
        </h2>
        <p className="text-sm text-muted-foreground">{text}</p>
      </div>
      {children}
    </section>
  );
}

function Row({ title, text, onChange }: { title: string; text: ReactNode; onChange?: () => void }) {
  const t = useTranslations('setup.whatsapp');
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-lg px-2.5 py-2">
      <span className="grid min-w-0 flex-1">
        <span className="font-semibold">{title}</span>
        <span className="text-sm text-muted-foreground">{text}</span>
      </span>
      {onChange && (
        <Button size="sm" variant="outline" onClick={onChange}>
          {t('change')}
        </Button>
      )}
    </li>
  );
}

/**
 * WhatsApp messages (docs/whatsapp-messages.md#what-the-admin-sets): what each role gets besides
 * new work, and about how many messages that makes. The admin sees numbers of people, never who.
 */
export default function WhatsAppSetupPage() {
  const t = useTranslations('setup.whatsapp');
  const setup = useWhatsAppSetup();
  const [open, setOpen] = useState<Open | null>(null);
  const data = setup.data;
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
          {data && !data.available && (
            <p className="w-fit rounded-xl bg-warning px-3.5 py-2.5 text-sm text-warning-foreground">
              {t('off')}
            </p>
          )}
          {data && !data.saved && <p className="text-sm text-muted-foreground">{t('starting')}</p>}
        </div>
      </div>
      <ProblemMessage error={setup.error} />
      {data && (
        <>
          <Summaries setup={data} onOpen={setOpen} />
          <Alerts setup={data} onOpen={setOpen} />
          <Limits settings={data.settings} onOpen={setOpen} />
          <Estimate setup={data} />
        </>
      )}
      {data && open?.box === 'summary' && (
        <SummaryDialog
          summary={open.summary}
          setup={data}
          onClose={() => setOpen(null)}
          {...(open.summary && {
            onRemove: () => setOpen({ box: 'remove', summary: open.summary as WhatsAppSummary }),
          })}
        />
      )}
      {data && open?.box === 'topic' && (
        <TopicDialog topic={open.topic} setup={data} onClose={() => setOpen(null)} />
      )}
      {data && open?.box === 'limits' && <LimitsBox setup={data} onClose={() => setOpen(null)} />}
      {data && open?.box === 'remove' && (
        <RemoveSummary setup={data} summary={open.summary} onClose={() => setOpen(null)} />
      )}
    </div>
  );
}

const peopleIn = (setup: WhatsAppSetup, roles: string[]) =>
  setup.roles.filter((r) => roles.includes(r.key)).reduce((sum, r) => sum + r.people, 0);

function Summaries({ setup, onOpen }: { setup: WhatsAppSetup; onOpen: (open: Open) => void }) {
  const t = useTranslations('setup.whatsapp.summaries');
  const when = useWhenWords();
  const { summaries } = setup.settings;
  return (
    <Section id="summaries" title={t('title')} text={t('text')}>
      {summaries.length === 0 ? (
        <p className="empty-note">{t('none')}</p>
      ) : (
        <ul className="well grid gap-1 p-2">
          {summaries.map((s) => (
            <Row
              key={s.id}
              title={s.name}
              text={
                <>
                  {t('line', { when: when(s.when), time: s.at })}
                  <br />
                  {t('roles', {
                    count: peopleIn(setup, s.roles),
                    roles: setup.roles
                      .filter((r) => s.roles.includes(r.key))
                      .map((r) => r.name)
                      .join(', '),
                  })}
                </>
              }
              onChange={() => onOpen({ box: 'summary', summary: s })}
            />
          ))}
        </ul>
      )}
      <Button
        variant="secondary"
        className="justify-self-start"
        onClick={() => onOpen({ box: 'summary', summary: null })}
      >
        <Plus aria-hidden />
        {t('add')}
      </Button>
    </Section>
  );
}

function Alerts({ setup, onOpen }: { setup: WhatsAppSetup; onOpen: (open: Open) => void }) {
  const t = useTranslations('setup.whatsapp.alerts');
  const { alerts } = setup.settings;
  const nameOf = (key: string) => setup.roles.find((r) => r.key === key)?.name ?? key;
  return (
    <Section id="alerts" title={t('title')} text={t('text')}>
      <ul className="well grid gap-1 p-2">
        <Row title={t('newWork')} text={t('always')} />
        {SETTABLE_TOPICS.map((topic) => (
          <Row
            key={topic}
            title={t(`topics.${topic}`)}
            text={[
              t(`delivery.${alerts[topic].everyone}`),
              ...Object.entries(alerts[topic].roles).map(([role, how]) =>
                t('except', { role: nameOf(role), how: t(`delivery.${how}`) }),
              ),
            ].join(' · ')}
            onChange={() => onOpen({ box: 'topic', topic })}
          />
        ))}
      </ul>
    </Section>
  );
}

function Limits({
  settings,
  onOpen,
}: {
  settings: WhatsAppSettings;
  onOpen: (open: Open) => void;
}) {
  const t = useTranslations('setup.whatsapp.limits');
  return (
    <Section id="limits" title={t('title')} text={t('hours', settings.hours)}>
      <ul className="well grid gap-1 p-2">
        <Row
          title={t('mostTitle')}
          text={t('most', { count: settings.maxPerDay })}
          onChange={() => onOpen({ box: 'limits' })}
        />
      </ul>
    </Section>
  );
}

function Estimate({ setup }: { setup: WhatsAppSetup }) {
  const t = useTranslations('setup.whatsapp.estimate');
  const { settings } = setup;
  return (
    <Section id="estimate" title={t('title')} text={t('text')}>
      <ul className="well grid gap-1 p-2">
        {setup.roles
          .filter((r) => r.people > 0)
          .map((role) => {
            const count = Math.round(messagesPerDay(settings, role.key, role.rates) * 10) / 10;
            const many = count > settings.tooMany;
            return (
              <li
                key={role.key}
                className="flex flex-wrap items-baseline justify-between gap-x-3 rounded-lg px-2.5 py-1.5 text-sm"
              >
                <span>
                  <span className="font-semibold">{role.name}</span>{' '}
                  <span className="text-xs text-muted-foreground">
                    {t('linked', { linked: role.linked, people: role.people })}
                    {role.quieter > 0 && ` · ${t('quieter', { count: role.quieter })}`}
                  </span>
                </span>
                <span className={cn('tabular-nums', many && 'font-semibold text-bad-foreground')}>
                  {t('perDay', { count })}
                  {many && ` · ${t('tooMany')}`}
                </span>
              </li>
            );
          })}
      </ul>
    </Section>
  );
}

function RemoveSummary({
  setup,
  summary,
  onClose,
}: {
  setup: WhatsAppSetup;
  summary: WhatsAppSummary;
  onClose: () => void;
}) {
  const t = useTranslations('setup.whatsapp.confirm');
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () =>
      api(putWhatsAppSetup, {
        ifMatch: setup.version,
        body: {
          ...setup.settings,
          summaries: setup.settings.summaries.filter((s) => s.id !== summary.id),
        },
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(queryKeys.whatsappSetup, saved);
      onClose();
    },
  });
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('removeTitle', { name: summary.name })}
      text={t('removeText', { count: peopleIn(setup, summary.roles) })}
      confirmLabel={t('removeYes')}
      pending={remove.isPending}
      error={remove.error}
      onConfirm={() => remove.mutate()}
    />
  );
}
