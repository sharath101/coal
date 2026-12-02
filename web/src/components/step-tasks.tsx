'use client';

import type { DocumentSummary, GivenTask, StepView } from '@coal/shared';
import { CheckCircle2, Circle, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FileLinkButton } from '@/components/file-link-button';
import { NewTaskDialog } from '@/components/new-task-dialog';
import { Pill } from '@/components/status-badge';
import { TaskDoneDialog, TaskReopenDialog } from '@/components/task-dialogs';
import { Button } from '@/components/ui/button';
import { formatDate, formatTime } from '@/lib/format';

/**
 * The work people gave at a step (P140): who has each task, when it is due, how late it is, what it
 * asked for and what came back. Open ones first; the finished ones sit under one line. Whoever
 * works on the project adds one; the person it is for marks it done; whoever gave it reopens it.
 */
export function StepTasks({
  projectId,
  step,
  documents,
}: {
  projectId: string;
  step: StepView;
  /** The step's documents that are made, to link a task that asks for entries of one. */
  documents: DocumentSummary[];
}) {
  const t = useTranslations('stepTasks');
  const [adding, setAdding] = useState(false);
  const open = step.givenTasks.filter(
    (task) => task.status === 'open' || task.status === 'waiting',
  );
  const finished = step.givenTasks.filter((task) => task.status === 'done');
  if (step.givenTasks.length === 0 && !step.actions.giveTask) return null;
  const hrefOf = (task: GivenTask) => {
    const made = documents.find((d) => d.type.code === task.wantsDocument?.code);
    return made ? `/projects/${projectId}/documents/${made.id}` : null;
  };
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {t('heading')}
        </h4>
        {step.actions.giveTask && (
          <Button size="xs" variant="outline" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            {t('add')}
          </Button>
        )}
      </div>
      {open.length === 0 && finished.length === 0 && (
        <p className="text-muted-foreground">{t('none')}</p>
      )}
      {open.length > 0 && (
        <ul className="grid gap-1.5">
          {open.map((task) => (
            <TaskLine key={task.id} task={task} documentHref={hrefOf(task)} />
          ))}
        </ul>
      )}
      {finished.length > 0 && (
        // A few finished tasks stay in view, where they can be reopened; a long list folds away.
        <details className="group" open={finished.length <= 3}>
          <summary className="cursor-pointer text-xs text-muted-foreground">
            {t('doneCount', { count: finished.length })}
          </summary>
          <ul className="mt-1.5 grid gap-1.5">
            {finished.map((task) => (
              <TaskLine key={task.id} task={task} documentHref={hrefOf(task)} />
            ))}
          </ul>
        </details>
      )}
      <NewTaskDialog
        open={adding}
        onOpenChange={setAdding}
        step={{ projectId, stepKey: step.key, stepName: step.name, documents: step.documents }}
      />
    </div>
  );
}

function TaskLine({ task, documentHref }: { task: GivenTask; documentHref: string | null }) {
  const t = useTranslations('stepTasks');
  const [box, setBox] = useState<'done' | 'reopen' | null>(null);
  const done = task.status === 'done';
  const person = task.assignee?.name ?? '';
  return (
    <li className="grid gap-1 rounded-md border bg-background p-2">
      <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
        {done ? (
          <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-emerald-600" />
        ) : (
          <Circle aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="sr-only">{t(done ? 'stateDone' : 'stateOpen')}</span>
        <span className="min-w-0 flex-1 font-medium">{task.title}</span>
        <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>{person}</span>
          {done && task.doneAt ? (
            <span>{t('doneOn', { when: formatTime(task.doneAt) })}</span>
          ) : (
            task.dueOn && <span>{t('due', { date: formatDate(task.dueOn) })}</span>
          )}
          {!done && task.daysLate > 0 && (
            <Pill tone="bad">{t('late', { count: task.daysLate })}</Pill>
          )}
        </span>
      </div>
      {!task.wordsHidden && (
        <div className="grid gap-0.5 pl-6 text-xs text-muted-foreground">
          {task.body && <p className="whitespace-pre-line">{task.body}</p>}
          <p>
            {task.assignedBy &&
              t(task.viaAi ? 'fromViaAi' : 'from', { name: task.assignedBy.name })}
            {task.pendingRequest && <> · {t('notAnswered')}</>}
            {task.wants === 'document' && <> · {t('wantsDocument')}</>}
            {task.wants === 'entries' && (
              <>
                {' · '}
                {t('wantsEntries', { name: task.wantsDocument?.name ?? '' })}
                {documentHref && (
                  <>
                    {' '}
                    <Link href={documentHref} className="underline underline-offset-2">
                      {t('openDocument')}
                    </Link>
                  </>
                )}
              </>
            )}
          </p>
          {task.returned.length > 0 && (
            <p className="flex flex-wrap items-center gap-x-2 text-foreground">
              <span className="text-muted-foreground">{t('cameBackWith')}</span>
              {task.returned.map((file) => (
                <FileLinkButton key={file.sourceId} fileId={file.fileId} name={file.name} />
              ))}
            </p>
          )}
          {task.notes.map((note) => (
            <p key={`${note.kind}-${note.at}`}>
              <span className="font-medium text-foreground">
                {t(`note.${note.kind}`, { name: note.by.name })}
              </span>{' '}
              {note.body}
            </p>
          ))}
        </div>
      )}
      {(task.can.done || task.can.reopen) && (
        <div className="flex gap-2 pl-6">
          {task.can.done && (
            <Button size="xs" onClick={() => setBox('done')}>
              {t('markDone')}
            </Button>
          )}
          {task.can.reopen && (
            <Button size="xs" variant="outline" onClick={() => setBox('reopen')}>
              {t('reopen')}
            </Button>
          )}
        </div>
      )}
      {box === 'done' && (
        <TaskDoneDialog
          task={task}
          documentHref={documentHref}
          open
          onOpenChange={(next) => !next && setBox(null)}
        />
      )}
      {box === 'reopen' && (
        <TaskReopenDialog
          task={task}
          assignee={person}
          open
          onOpenChange={(next) => !next && setBox(null)}
        />
      )}
    </li>
  );
}
