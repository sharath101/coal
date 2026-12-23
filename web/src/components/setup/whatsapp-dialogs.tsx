'use client';

import {
  DELIVERIES,
  LATE_REPEATS,
  dateOfInstant,
  deliveryOf,
  putWhatsAppSetup,
  rolesTouched,
  sampleSummary,
  settingsProblems,
  SUMMARY_PARTS,
  summaryWait,
  type Delivery,
  type LateRepeat,
  type SettableTopic,
  type SummaryPart,
  type SummaryWhen,
  type WhatsAppSettings,
  type WhatsAppSetup,
  type WhatsAppSummary,
} from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState, type ReactNode } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { selectClass } from '@/components/ui/select-class';
import { WaBubble } from '@/components/whatsapp/bubble';
import { api } from '@/lib/api';
import { queryKeys } from '@/lib/queries';

/**
 * The admin's boxes on the WhatsApp page (docs/whatsapp-messages.md#what-the-admin-sets): a
 * summary, how one thing is told, and the hours. Each asks before it saves, and says how many
 * people get something different.
 */

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const toggled = <T,>(list: T[], x: T) =>
  list.includes(x) ? list.filter((y) => y !== x) : [...list, x];

/** "Every working day", "Friday", "Day 1 of each month". */
export function useWhenWords() {
  const t = useTranslations('setup.whatsapp.summaries');
  return (when: SummaryWhen): string =>
    when.every === 'working_day'
      ? t('every.working_day')
      : when.every === 'month'
        ? t('monthLine', { day: when.day })
        : [...when.days]
            .sort((a, b) => a - b)
            .map((d) => t(`days.${d}` as 'days.1'))
            .join(', ');
}

function Box({
  title,
  text,
  setup,
  next,
  problems = [],
  onClose,
  children,
  extra,
}: {
  title: string;
  text: string;
  setup: WhatsAppSetup;
  /** The settings as they would be saved. */
  next: WhatsAppSettings;
  /** Reasons of the box's own that it can't be saved. */
  problems?: string[];
  onClose: () => void;
  children: ReactNode;
  extra?: ReactNode;
}) {
  const t = useTranslations('setup.whatsapp');
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const save = useMutation({
    mutationFn: () => api(putWhatsAppSetup, { body: next, ifMatch: setup.version }),
    onSuccess: (saved) => {
      queryClient.setQueryData(queryKeys.whatsappSetup, saved);
      onClose();
    },
    onError: () => setAsking(false),
  });
  const reasons = [
    ...problems,
    ...new Set(
      settingsProblems(
        next,
        setup.roles.map((r) => r.key),
      ).map((p) => t(`problems.${p.code}`)),
    ),
  ];
  const touched = rolesTouched(
    setup.settings,
    next,
    setup.roles.map((r) => r.key),
  );
  const people = setup.roles
    .filter((r) => touched.includes(r.key))
    .reduce((sum, r) => sum + r.people, 0);
  if (asking) {
    return (
      <ConfirmDialog
        open
        onOpenChange={(open) => !open && setAsking(false)}
        title={t('confirm.title')}
        text={t('confirm.text', { count: people })}
        confirmLabel={t('confirm.yes')}
        pending={save.isPending}
        error={save.error}
        onConfirm={() => save.mutate()}
      />
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle className="text-xl font-bold">{title}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{text}</DialogDescription>
        <form
          className="grid gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (reasons.length === 0) setAsking(true);
          }}
        >
          {children}
          {reasons.length > 0 && (
            <ul role="alert" className="grid gap-1 text-sm text-destructive">
              {reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
          <ProblemMessage error={save.error} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={reasons.length > 0}>
              {t('save')}
            </Button>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('cancel')}
            </Button>
            {extra}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const NEW_SUMMARY: WhatsAppSummary = {
  id: '',
  name: '',
  roles: [],
  parts: ['my-work'],
  when: { every: 'working_day' },
  at: '08:30',
};

/** Adds or changes a summary: its name, who gets it, what it holds, and when it comes. */
export function SummaryDialog({
  summary,
  setup,
  onClose,
  onRemove,
}: {
  summary: WhatsAppSummary | null;
  setup: WhatsAppSetup;
  onClose: () => void;
  onRemove?: () => void;
}) {
  const t = useTranslations('setup.whatsapp.summaries');
  const tAll = useTranslations('setup.whatsapp');
  const id = useId();
  const [draft, setDraft] = useState<WhatsAppSummary>(summary ?? NEW_SUMMARY);
  const [previewing, setPreviewing] = useState(false);
  const set = (patch: Partial<WhatsAppSummary>) => setDraft((d) => ({ ...d, ...patch }));
  const { when, parts } = draft;
  const saved = { ...draft, name: draft.name.trim(), id: draft.id || newId(setup) };
  const next: WhatsAppSettings = {
    ...setup.settings,
    summaries: summary
      ? setup.settings.summaries.map((x) => (x.id === summary.id ? saved : x))
      : [...setup.settings.summaries, saved],
  };
  const move = (from: number, by: -1 | 1) => {
    const list = [...parts];
    const [part] = list.splice(from, 1);
    list.splice(from + by, 0, part as SummaryPart);
    set({ parts: list });
  };
  const left = SUMMARY_PARTS.filter((p) => !parts.includes(p));

  return (
    <>
      <Box
        title={summary ? t('changeTitle', { name: summary.name }) : t('addTitle')}
        text={t('help')}
        setup={setup}
        next={next}
        problems={[
          ...(draft.name.trim().length < 2 ? [tAll('nameNeeded')] : []),
          ...(when.every === 'weekdays' && when.days.length === 0 ? [tAll('dayNeeded')] : []),
        ]}
        onClose={onClose}
        extra={
          onRemove && (
            <Button type="button" variant="ghost" className="ml-auto" onClick={onRemove}>
              {t('remove')}
            </Button>
          )
        }
      >
        <div className="grid gap-2">
          <Label htmlFor={`${id}-name`}>{t('name')}</Label>
          <Input
            id={`${id}-name`}
            value={draft.name}
            maxLength={40}
            onChange={(e) => set({ name: e.target.value })}
          />
        </div>

        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">{t('who')}</legend>
          <div className="well grid max-h-48 gap-1.5 overflow-y-auto p-3.5 sm:grid-cols-2">
            {setup.roles.map((role) => (
              <label key={role.key} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={draft.roles.includes(role.key)}
                  onChange={() => set({ roles: toggled(draft.roles, role.key) })}
                />
                {t('role', { name: role.name, count: role.people })}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid gap-2">
          <span className="text-sm font-medium">{t('what')}</span>
          {parts.length > 0 && (
            <ol className="well grid gap-1 p-2">
              {parts.map((part, i) => {
                const name = tAll(`parts.${part}`);
                return (
                  <li key={part} className="inlay flex items-center gap-1 py-1 pr-1 pl-3 text-sm">
                    <span className="min-w-0 flex-1">{name}</span>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={t('up', { name })}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={t('down', { name })}
                      disabled={i === parts.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={t('takeOff', { name })}
                      onClick={() => set({ parts: parts.filter((p) => p !== part) })}
                    >
                      <X aria-hidden />
                    </Button>
                  </li>
                );
              })}
            </ol>
          )}
          {left.length > 0 && (
            <select
              aria-label={t('addPart')}
              className={selectClass}
              value=""
              onChange={(e) => set({ parts: [...parts, e.target.value as SummaryPart] })}
            >
              <option value="" disabled>
                {t('choosePart')}
              </option>
              {left.map((part) => (
                <option key={part} value={part}>
                  {tAll(`parts.${part}`)}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor={`${id}-when`}>{t('when')}</Label>
            <select
              id={`${id}-when`}
              className={selectClass}
              value={when.every}
              onChange={(e) =>
                set({
                  when:
                    e.target.value === 'weekdays'
                      ? { every: 'weekdays', days: [5] }
                      : e.target.value === 'month'
                        ? { every: 'month', day: 1 }
                        : { every: 'working_day' },
                })
              }
            >
              {(['working_day', 'weekdays', 'month'] as const).map((every) => (
                <option key={every} value={every}>
                  {t(`every.${every}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-at`}>{t('time')}</Label>
            <Input
              id={`${id}-at`}
              type="time"
              required
              value={draft.at}
              onChange={(e) => e.target.value && set({ at: e.target.value })}
            />
          </div>
        </div>
        {when.every === 'weekdays' && (
          <div className="well flex flex-wrap gap-x-4 gap-y-1.5 p-3.5">
            {WEEKDAYS.map((d) => (
              <label key={d} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={when.days.includes(d)}
                  onChange={() => set({ when: { every: 'weekdays', days: toggled(when.days, d) } })}
                />
                {t(`days.${d}` as 'days.1')}
              </label>
            ))}
          </div>
        )}
        {when.every === 'month' && (
          <div className="grid gap-2">
            <Label htmlFor={`${id}-day`}>{t('monthDay')}</Label>
            <Input
              id={`${id}-day`}
              type="number"
              min={1}
              max={28}
              value={when.day}
              onChange={(e) =>
                set({
                  when: {
                    every: 'month',
                    day: Math.min(28, Math.max(1, Math.round(Number(e.target.value) || 1))),
                  },
                })
              }
            />
          </div>
        )}
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="justify-self-start"
          onClick={() => setPreviewing(true)}
        >
          {t('preview')}
        </Button>
      </Box>
      <Dialog open={previewing} onOpenChange={setPreviewing}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">{t('previewTitle')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {t('previewText')}
          </DialogDescription>
          <div className="rounded-card bg-phone-ground p-4">
            <WaBubble message={sampleSummary(draft.name, parts, dateOfInstant(new Date()))} />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** An id no other summary has. */
function newId(setup: WhatsAppSetup): string {
  const taken = new Set(setup.settings.summaries.map((s) => s.id));
  let n = taken.size + 1;
  while (taken.has(`summary-${n}`)) n += 1;
  return `summary-${n}`;
}

/** How people hear of one thing: everyone the same way, and the roles that are different. */
export function TopicDialog({
  topic,
  setup,
  onClose,
}: {
  topic: SettableTopic;
  setup: WhatsAppSetup;
  onClose: () => void;
}) {
  const t = useTranslations('setup.whatsapp.alerts');
  const id = useId();
  const { settings } = setup;
  const [how, setHow] = useState(settings.alerts[topic]);
  const [repeat, setRepeat] = useState(settings.lateRepeat);
  const next: WhatsAppSettings = {
    ...settings,
    alerts: { ...settings.alerts, [topic]: how },
    lateRepeat: repeat,
  };
  const nameOf = (key: string) => setup.roles.find((r) => r.key === key)?.name ?? key;
  const different = Object.keys(how.roles);
  const others = setup.roles.filter((r) => !different.includes(r.key));
  const setRole = (key: string, value: Delivery | null) =>
    setHow((h) => {
      const { [key]: _was, ...rest } = h.roles;
      return { ...h, roles: value ? { ...rest, [key]: value } : rest };
    });
  const setRepeatOf = (key: string | null, value: LateRepeat) =>
    setRepeat((r) =>
      key ? { ...r, roles: { ...r.roles, [key]: value } } : { ...r, everyone: value },
    );

  // Where "in the summary" would make a role wait for days, or for ever, the box says so.
  const waits = setup.roles
    .filter((r) => r.people > 0 && deliveryOf(next, topic, r.key) === 'summary')
    .map((r) => ({ name: r.name, wait: summaryWait(next, r.key) }))
    .filter((r) => r.wait !== 'day');

  const repeatSelect = (key: string | null, label: string) => (
    <div className="grid gap-1.5">
      <Label htmlFor={`${id}-repeat-${key ?? 'all'}`} className="text-xs">
        {label}
      </Label>
      <select
        id={`${id}-repeat-${key ?? 'all'}`}
        className={selectClass}
        value={key ? (repeat.roles[key] ?? repeat.everyone) : repeat.everyone}
        onChange={(e) => setRepeatOf(key, e.target.value as LateRepeat)}
      >
        {LATE_REPEATS.map((r) => (
          <option key={r} value={r}>
            {t(`repeats.${r}`)}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <Box
      title={t('changeTitle', { topic: t(`topics.${topic}`) })}
      text={t('help')}
      setup={setup}
      next={next}
      onClose={onClose}
    >
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">{t('everyone')}</legend>
        <div className="well grid gap-2.5 p-3.5">
          {DELIVERIES.map((d) => (
            <label key={d} className="flex items-start gap-2.5 text-sm">
              <input
                type="radio"
                name={`${id}-everyone`}
                className="mt-0.5 size-4"
                checked={how.everyone === d}
                onChange={() => setHow((h) => ({ ...h, everyone: d }))}
              />
              <span className="grid">
                <span className="font-medium">{t(`delivery.${d}`)}</span>
                <span className="text-xs text-muted-foreground">{t(`deliveryHelp.${d}`)}</span>
              </span>
            </label>
          ))}
          {topic === 'late' && how.everyone === 'now' && repeatSelect(null, t('repeat'))}
        </div>
      </fieldset>

      <div className="grid gap-2">
        <span className="text-sm font-medium">{t('different')}</span>
        {different.length > 0 && (
          <ul className="well grid gap-2 p-2">
            {different.map((key) => (
              <li key={key} className="inlay grid gap-2 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Label htmlFor={`${id}-${key}`} className="min-w-0 flex-1">
                    {nameOf(key)}
                  </Label>
                  <select
                    id={`${id}-${key}`}
                    className={`${selectClass} w-auto`}
                    value={how.roles[key]}
                    onChange={(e) =>
                      setRole(key, e.target.value === 'same' ? null : (e.target.value as Delivery))
                    }
                  >
                    {DELIVERIES.map((d) => (
                      <option key={d} value={d}>
                        {t(`delivery.${d}`)}
                      </option>
                    ))}
                    <option value="same">{t('same')}</option>
                  </select>
                </div>
                {topic === 'late' &&
                  how.roles[key] === 'now' &&
                  repeatSelect(key, t('repeatOf', { role: nameOf(key) }))}
              </li>
            ))}
          </ul>
        )}
        <select
          aria-label={t('addRole')}
          className={selectClass}
          value=""
          onChange={(e) => setRole(e.target.value, how.everyone === 'now' ? 'summary' : 'now')}
        >
          <option value="" disabled>
            {t('addRole')}
          </option>
          {others.map((r) => (
            <option key={r.key} value={r.key}>
              {r.name}
            </option>
          ))}
        </select>
      </div>
      {waits.length > 0 && (
        <ul className="grid gap-1 rounded-xl bg-warning p-3.5 text-sm text-warning-foreground">
          {waits.map((r) => (
            <li key={r.name}>
              {t(r.wait === 'days' ? 'waitDays' : 'waitNever', { role: r.name })}
            </li>
          ))}
        </ul>
      )}
    </Box>
  );
}

/** When COAL may write, and the most it may send. */
export function LimitsBox({ setup, onClose }: { setup: WhatsAppSetup; onClose: () => void }) {
  const t = useTranslations('setup.whatsapp.limits');
  const id = useId();
  const [hours, setHours] = useState(setup.settings.hours);
  const [max, setMax] = useState(setup.settings.maxPerDay);
  const [tooMany, setTooMany] = useState(setup.settings.tooMany);
  const whole = (text: string, from: number, to: number) =>
    Math.min(to, Math.max(from, Math.round(Number(text) || 0)));
  return (
    <Box
      title={t('changeTitle')}
      text={t('help')}
      setup={setup}
      next={{ ...setup.settings, hours, maxPerDay: max, tooMany }}
      onClose={onClose}
    >
      <div className="grid grid-cols-2 gap-3">
        {(['from', 'to'] as const).map((edge) => (
          <div key={edge} className="grid gap-2">
            <Label htmlFor={`${id}-${edge}`}>{t(edge)}</Label>
            <Input
              id={`${id}-${edge}`}
              type="time"
              required
              value={hours[edge]}
              onChange={(e) =>
                e.target.value && setHours((h) => ({ ...h, [edge]: e.target.value }))
              }
            />
          </div>
        ))}
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-max`}>{t('max')}</Label>
        <Input
          id={`${id}-max`}
          type="number"
          min={0}
          max={20}
          value={max}
          onChange={(e) => setMax(whole(e.target.value, 0, 20))}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-many`}>{t('tooMany')}</Label>
        <Input
          id={`${id}-many`}
          type="number"
          min={1}
          max={50}
          value={tooMany}
          onChange={(e) => setTooMany(whole(e.target.value, 1, 50))}
        />
      </div>
    </Box>
  );
}
