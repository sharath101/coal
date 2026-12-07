'use client';

import { assignTask } from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ProblemMessage } from '@/components/problem-message';
import { Pill } from '@/components/status-badge';
import { api } from '@/lib/api';
import { queryKeys, useAssignChoices, useRefreshWork } from '@/lib/queries';
import { cn } from '@/lib/utils';

/**
 * Giving a step's work to someone (P164): the lead picks one of their people, seeing what each
 * has open, how much of it is late and how much is due this week, and the button names who gets
 * it. The same box moves work someone already has. Nothing happens until that button is pressed.
 */
export function AssignTaskDialog({
  taskId,
  title,
  open,
  onOpenChange,
}: {
  taskId: string;
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('assign');
  const group = useId();
  const queryClient = useQueryClient();
  const refreshWork = useRefreshWork();
  const choices = useAssignChoices(taskId, open);
  const [chosen, setChosen] = useState<string | null>(null);
  const people = choices.data?.people ?? [];
  const holder = people.find((c) => c.current);
  const person = people.find((c) => c.person.id === chosen && !c.current);
  const close = () => {
    onOpenChange(false);
    setChosen(null);
    assign.reset();
  };
  const assign = useMutation({
    mutationFn: () =>
      api(assignTask, { params: { id: taskId }, body: { assigneeId: person?.person.id ?? '' } }),
    onSuccess: () => {
      close();
      // The person's load on My team changes with it.
      void queryClient.invalidateQueries({ queryKey: queryKeys.team });
      void refreshWork();
    },
  });

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => !next && close()}
      title={t('title')}
      text={holder ? t('moveText', { title, name: holder.person.name }) : t('text', { title })}
      confirmLabel={person ? t('yes', { name: person.person.name }) : t('choose')}
      confirmDisabled={!person}
      pending={assign.isPending}
      error={assign.error}
      onConfirm={() => assign.mutate()}
    >
      <ProblemMessage error={choices.error} />
      {choices.isSuccess && people.length === 0 && <p className="empty-note">{t('none')}</p>}
      {people.length > 0 && (
        <fieldset className="grid gap-2">
          <legend className="sr-only">{t('choose')}</legend>
          {people.map((c) => (
            <label
              key={c.person.id}
              className={cn(
                'well flex items-center gap-3 px-4 py-3 transition-[background-color,box-shadow] duration-200 ease-out-soft has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/30',
                c.current ? 'opacity-60' : 'cursor-pointer hover:bg-muted',
                chosen === c.person.id && !c.current && 'bg-info ring-2 ring-primary/40',
              )}
            >
              <input
                type="radio"
                name={group}
                className="size-4 shrink-0"
                checked={chosen === c.person.id && !c.current}
                disabled={c.current}
                onChange={() => setChosen(c.person.id)}
              />
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="text-sm font-semibold">{c.person.name}</span>
                <span className="text-xs text-muted-foreground">{c.position}</span>
              </span>
              <span className="grid shrink-0 justify-items-end gap-0.5 text-xs">
                {c.current && <Pill tone="neutral">{t('current')}</Pill>}
                <span className="font-medium">{t('open', { count: c.now.open })}</span>
                {c.now.late > 0 && (
                  <span className="font-medium text-bad-foreground">
                    {t('late', { count: c.now.late })}
                  </span>
                )}
                {c.now.dueThisWeek > 0 && (
                  <span className="text-muted-foreground">
                    {t('dueThisWeek', { count: c.now.dueThisWeek })}
                  </span>
                )}
              </span>
            </label>
          ))}
        </fieldset>
      )}
    </ConfirmDialog>
  );
}
