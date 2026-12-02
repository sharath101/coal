'use client';

import {
  createTask,
  needsDueDate,
  stepLabel,
  type CreateTaskBody,
  type StepDocument,
  type TaskWants,
} from '@coal/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { selectClass } from '@/components/ui/select-class';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { todayIst } from '@/lib/format';
import { useMe, usePeople, useRefreshWork } from '@/lib/queries';

/** The step a task is given at: it is fixed by where the form was opened. */
export interface TaskFormStep {
  projectId: string;
  stepKey: string;
  stepName: string;
  /** The step's documents, one of which the person can be asked to fill entries of. */
  documents: StepDocument[];
}

/**
 * A task for myself, work for someone below me, or a request to anyone else. The server decides
 * which from the reporting line, and the form shows its answer before saving. Work for someone
 * else always has a date. Opened from a step, the task belongs to that step and can ask for
 * something back: a document, or entries of one of the step's documents (P140).
 */
export function TaskForm({ step, onDone }: { step?: TaskFormStep; onDone: () => void }) {
  const t = useTranslations('tasks');
  const id = useId();
  const me = useMe();
  const people = usePeople();
  const refreshWork = useRefreshWork();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [wants, setWants] = useState<TaskWants>('nothing');
  // A document only some people may open is not offered: the form can't say who may fill it.
  const fillable = (step?.documents ?? []).filter((d) => !d.restricted);
  const [documentCode, setDocumentCode] = useState(fillable[0]?.code ?? '');
  const forSomeoneElse = !!assigneeId;
  const asks = step && forSomeoneElse ? wants : 'nothing';
  const draft: CreateTaskBody = {
    title: title.trim().length >= 3 ? title : 'A new task',
    body,
    wants: 'nothing',
    ...(assigneeId && { assigneeId }),
    ...(step && { projectId: step.projectId, stepKey: step.stepKey }),
  };
  // What it would become, from the server's own rule. Work for someone else needs a date, and
  // what it becomes doesn't depend on which, so the preview asks with today's until one is chosen.
  const preview = useQuery({
    queryKey: ['task-preview', assigneeId, step?.projectId ?? '', step?.stepKey ?? ''],
    queryFn: () =>
      api(createTask, {
        query: { preview: 'true' },
        body: { ...draft, ...(assigneeId && { dueOn: dueOn || todayIst() }) },
      }),
  });
  const save = useMutation({
    mutationFn: () =>
      api(createTask, {
        body: {
          ...draft,
          title,
          wants: asks,
          ...(dueOn && { dueOn }),
          ...(asks === 'entries' && { documentCode }),
        },
      }),
    onSuccess: () => {
      void refreshWork();
      onDone();
    },
  });
  const kind = preview.data?.task.kind;
  const name = preview.data?.task.assignee?.name ?? '';
  const dateMissing = needsDueDate(forSomeoneElse) && !dueOn;
  const choices: TaskWants[] = [
    'nothing',
    'document',
    ...(fillable.length > 0 ? ['entries' as const] : []),
  ];

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {step && (
        <p className="text-sm text-muted-foreground">
          {t('forStep', { step: stepLabel(step.stepKey), name: step.stepName })}
        </p>
      )}
      <div className="grid gap-2">
        <Label htmlFor={`${id}-title`}>{t('fieldTitle')}</Label>
        <Input
          id={`${id}-title`}
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-body`}>{t('fieldBody')}</Label>
        <Textarea
          id={`${id}-body`}
          value={body}
          maxLength={2000}
          onChange={(e) => setBody(e.target.value)}
        />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor={`${id}-person`}>{t('fieldPerson')}</Label>
          <select
            id={`${id}-person`}
            className={selectClass}
            value={assigneeId}
            onChange={(e) => setAssigneeId(e.target.value)}
          >
            <option value="">{t('me')}</option>
            {(people.data ?? [])
              .filter((p) => p.id !== me.data?.id && p.status === 'active')
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.role.name}
                </option>
              ))}
          </select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${id}-due`}>{t(forSomeoneElse ? 'fieldDue' : 'fieldDueOptional')}</Label>
          <Input
            id={`${id}-due`}
            type="date"
            min={todayIst()}
            value={dueOn}
            required={needsDueDate(forSomeoneElse)}
            onChange={(e) => setDueOn(e.target.value)}
          />
        </div>
      </div>
      {step && forSomeoneElse && (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">{t('wantsLegend')}</legend>
          {choices.map((choice) => (
            <label key={choice} className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name={`${id}-wants`}
                className="mt-1"
                checked={wants === choice}
                onChange={() => setWants(choice)}
              />
              <span className="grid">
                <span>{t(`wants.${choice}`)}</span>
                <span className="text-xs text-muted-foreground">{t(`wantsHint.${choice}`)}</span>
              </span>
            </label>
          ))}
          {wants === 'entries' && fillable.length > 0 && (
            <div className="grid gap-2 pl-6">
              <Label htmlFor={`${id}-document`}>{t('wantsDocument')}</Label>
              <select
                id={`${id}-document`}
                className={selectClass}
                value={documentCode}
                onChange={(e) => setDocumentCode(e.target.value)}
              >
                {fillable.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </fieldset>
      )}
      {kind && (
        <p className="text-sm text-muted-foreground">
          {kind === 'own'
            ? t('becomesOwn')
            : kind === 'work'
              ? t('becomesWork', { name })
              : t('becomesRequest', { name })}
        </p>
      )}
      <ProblemMessage error={save.error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={save.isPending || title.trim().length < 3 || dateMissing}>
          {t('send')}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('cancel')}
        </Button>
      </div>
    </form>
  );
}
