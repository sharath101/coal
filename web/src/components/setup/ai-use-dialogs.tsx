'use client';

import {
  AI_PERIODS,
  decideAiRequest,
  putAiLimits,
  type AiExtraRequest,
  type AiLimitSet,
  type AiPeriod,
  type AiUseSetup,
  type PutAiLimitsBody,
} from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { selectClass } from '@/components/ui/select-class';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { formatUsd } from '@/lib/format';
import { queryKeys } from '@/lib/queries';

/**
 * The admin's boxes on the Assistant use page (docs/ai-use.md#the-admins-page): a set of limits,
 * and the answer to a request for more. Each ends in a button that names what it does (P107).
 */

/** "US$5 a day · US$100 a month", or "No limit". */
export function useLimitSummary() {
  const t = useTranslations('setup.aiUse');
  return (set: AiLimitSet) => {
    const parts = AI_PERIODS.flatMap((period) => {
      const amount = set[period];
      return amount === null ? [] : [t(`per.${period}`, { amount: formatUsd(amount) })];
    });
    return parts.length > 0 ? parts.join(' · ') : t('noLimit');
  };
}

/** The whole set of limits as it is now, ready to send with one part changed. */
export const bodyOf = (setup: AiUseSetup): PutAiLimitsBody => ({
  everyone: setup.everyone,
  roles: setup.roles.map((role) => ({ roleKey: role.key, limits: role.limits })),
});

/** Saves a whole set of limits, and puts the page's answer in place. */
export function useSaveLimits(onSaved: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: PutAiLimitsBody) => api(putAiLimits, { body }),
    onSuccess: (setup) => {
      queryClient.setQueryData(queryKeys.aiUseSetup, setup);
      void queryClient.invalidateQueries({ queryKey: ['ai-use-setup', 'people'] });
      onSaved();
    },
  });
}

type Amounts = Record<AiPeriod, string>;
const amountsOf = (set: AiLimitSet): Amounts => ({
  day: set.day === null ? '' : String(set.day),
  week: set.week === null ? '' : String(set.week),
  month: set.month === null ? '' : String(set.month),
  year: set.year === null ? '' : String(set.year),
});
const setOf = (amounts: Amounts): AiLimitSet | null => {
  const set: AiLimitSet = { day: null, week: null, month: null, year: null };
  for (const period of AI_PERIODS) {
    const text = amounts[period].trim();
    if (text === '') continue;
    const amount = Number(text);
    if (!Number.isFinite(amount) || amount < 0) return null;
    set[period] = amount;
  }
  return set;
};

/** Four boxes in US dollars: empty means no limit. */
function AmountFields({
  amounts,
  onChange,
}: {
  amounts: Amounts;
  onChange: (amounts: Amounts) => void;
}) {
  const t = useTranslations('setup.aiUse');
  const id = useId();
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-1 text-sm font-semibold">{t('limitsLegend')}</legend>
      <div className="grid grid-cols-2 gap-3">
        {AI_PERIODS.map((period) => (
          <div key={period} className="grid gap-1">
            <label htmlFor={`${id}-${period}`} className="text-xs font-semibold">
              {t(`periodLabel.${period}`)}
            </label>
            <Input
              id={`${id}-${period}`}
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              placeholder={t('noLimit')}
              value={amounts[period]}
              onChange={(event) => onChange({ ...amounts, [period]: event.target.value })}
            />
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{t('limitsHelp')}</p>
    </fieldset>
  );
}

function BoxActions({
  label,
  pending,
  disabled = false,
  onCancel,
}: {
  label: string;
  pending: boolean;
  disabled?: boolean;
  onCancel: () => void;
}) {
  const tConfirm = useTranslations('confirm');
  return (
    <div className="flex gap-2">
      <Button type="submit" disabled={pending || disabled}>
        {label}
      </Button>
      <Button type="button" variant="ghost" onClick={onCancel}>
        {tConfirm('cancel')}
      </Button>
    </div>
  );
}

function Box({
  open,
  onClose,
  title,
  text,
  onSubmit,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  text: string;
  onSubmit: (event: FormEvent) => void;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogTitle className="text-xl font-bold">{title}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{text}</DialogDescription>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit(event);
          }}
        >
          {children}
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Whose limits a box changes. */
export type LimitsTarget = { kind: 'everyone' } | { kind: 'role'; key: string } | { kind: 'new' };

/**
 * Everyone's limits, or one role's. A new role is chosen in the box, and starts from everyone's
 * limits so no period is left without one by accident.
 */
export function LimitsDialog({
  setup,
  target,
  onClose,
}: {
  setup: AiUseSetup;
  target: LimitsTarget;
  onClose: () => void;
}) {
  const t = useTranslations('setup.aiUse');
  const current =
    target.kind === 'role'
      ? (setup.roles.find((role) => role.key === target.key)?.limits ?? setup.everyone)
      : setup.everyone;
  const [amounts, setAmounts] = useState(() => amountsOf(current));
  const choices = setup.roleOptions.filter(
    (option) => !setup.roles.some((role) => role.key === option.key),
  );
  const [chosen, setChosen] = useState(choices[0]?.key ?? '');
  const selectId = useId();
  const save = useSaveLimits(onClose);
  const set = setOf(amounts);
  const key = target.kind === 'everyone' ? null : target.kind === 'role' ? target.key : chosen;

  // Who the change reaches: a role's people, or everyone without a role of their own.
  const people =
    key === null
      ? setup.roleOptions
          .filter((option) => !setup.roles.some((role) => role.key === option.key))
          .reduce((n, option) => n + option.people, 0)
      : (setup.roleOptions.find((option) => option.key === key)?.people ?? 0);
  const roleName = setup.roleOptions.find((option) => option.key === key)?.name ?? '';

  const submit = () => {
    if (!set) return;
    const body = bodyOf(setup);
    if (key === null) body.everyone = set;
    else {
      body.roles = [
        ...body.roles.filter((role) => role.roleKey !== key),
        { roleKey: key, limits: set },
      ];
    }
    save.mutate(body);
  };

  return (
    <Box
      open
      onClose={onClose}
      title={
        target.kind === 'everyone'
          ? t('everyoneTitle')
          : target.kind === 'new'
            ? t('newRoleTitle')
            : t('roleTitle', { role: roleName })
      }
      text={target.kind === 'everyone' ? t('everyoneText') : t('roleText')}
      onSubmit={submit}
    >
      {target.kind === 'new' && (
        <div className="grid gap-1.5">
          <label htmlFor={selectId} className="text-sm font-semibold">
            {t('role')}
          </label>
          <select
            id={selectId}
            className={selectClass}
            value={chosen}
            onChange={(event) => setChosen(event.target.value)}
          >
            {choices.map((option) => (
              <option key={option.key} value={option.key}>
                {t('roleOption', { name: option.name, count: option.people })}
              </option>
            ))}
          </select>
        </div>
      )}
      <AmountFields amounts={amounts} onChange={setAmounts} />
      {!set && <p className="text-sm text-bad-foreground">{t('amountProblem')}</p>}
      <p className="text-sm text-muted-foreground">{t('reaches', { count: people })}</p>
      <ProblemMessage error={save.error} />
      <BoxActions
        label={t('save')}
        pending={save.isPending}
        disabled={!set || key === ''}
        onCancel={onClose}
      />
    </Box>
  );
}

/** Approving with an amount, or declining, with a note the person reads. */
export function DecideDialog({
  request,
  approve,
  onClose,
}: {
  request: AiExtraRequest;
  approve: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('setup.aiUse.decide');
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState(String(request.suggestedUsd));
  const [note, setNote] = useState('');
  const amountId = useId();
  const noteId = useId();
  const grant = Number(amount);
  const valid = !approve || (Number.isFinite(grant) && grant > 0);
  const decide = useMutation({
    mutationFn: () =>
      api(decideAiRequest, {
        params: { id: request.id },
        body: {
          approve,
          ...(approve && { grantUsd: grant }),
          ...(note.trim() && { note: note.trim() }),
        },
      }),
    onSuccess: (setup) => {
      queryClient.setQueryData(queryKeys.aiUseSetup, setup);
      void queryClient.invalidateQueries({ queryKey: ['ai-use-setup', 'people'] });
      onClose();
    },
  });
  return (
    <Box
      open
      onClose={onClose}
      title={
        approve
          ? t('approveTitle', { name: request.person.name })
          : t('declineTitle', { name: request.person.name })
      }
      text={approve ? t('approveText') : t('declineText')}
      onSubmit={() => valid && decide.mutate()}
    >
      {approve && (
        <div className="grid gap-1.5">
          <label htmlFor={amountId} className="text-sm font-semibold">
            {t('amount')}
          </label>
          <Input
            id={amountId}
            type="number"
            inputMode="decimal"
            min={0.01}
            step="0.01"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </div>
      )}
      <div className="grid gap-1.5">
        <label htmlFor={noteId} className="text-sm font-semibold">
          {t('note')}
        </label>
        <Textarea
          id={noteId}
          rows={2}
          maxLength={300}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      <ProblemMessage error={decide.error} />
      <BoxActions
        label={approve ? t('approve', { amount: valid ? formatUsd(grant) : '' }) : t('decline')}
        pending={decide.isPending}
        disabled={!valid}
        onCancel={onClose}
      />
    </Box>
  );
}
