'use client';

import { markNotificationRead, remindSigners, updateTask, type WidgetRow } from '@coal/shared';
import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { AssignTaskDialog } from '@/components/assign-task-dialog';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { RecordDeviationDialog } from '@/components/deviation-dialog';
import { ProblemMessage } from '@/components/problem-message';
import { ReturnRequestDialog, SignRequestDialog } from '@/components/row-signing-dialogs';
import { TaskConfirm } from '@/components/task-confirm';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { isDeviationRequired } from '@/lib/deviation';
import { useRefreshWork } from '@/lib/queries';

type Dialog = 'late' | 'time' | 'sign' | 'return' | 'remind' | 'assign' | null;

/** Whether the row has anything to do on it: giving work to someone needs its task. */
export function rowHasActions(row: WidgetRow): boolean {
  return row.actions.some((a) => a !== 'reassign' || !!row.ref.taskId);
}

/**
 * What the viewer may do with one row, as small buttons: the actions the API lists for the row,
 * where the row carries what the action needs. Marking done asks first, and marking a late task
 * done asks why it is late before that.
 */
export function RowActions({ row }: { row: WidgetRow }) {
  const t = useTranslations('widgets');
  const tWait = useTranslations('signOffWait');
  const refresh = useRefreshWork();
  const [dialog, setDialog] = useState<Dialog>(null);
  const { taskId, requestId, notificationId, projectId, stepKey } = row.ref;
  const has = (action: string) => row.actions.includes(action);

  const [confirming, setConfirming] = useState<'done' | null>(null);
  const done = useMutation({
    mutationFn: () => api(updateTask, { params: { id: taskId ?? '' }, body: { status: 'done' } }),
    onSuccess: () => {
      setConfirming(null);
      void refresh();
    },
    onError: (error) => {
      // A late task can't be closed until someone says why: ask now, then confirm again.
      if (isDeviationRequired(error)) {
        setConfirming(null);
        setDialog('late');
      }
    },
  });
  const read = useMutation({
    mutationFn: () => api(markNotificationRead, { params: { id: notificationId ?? '' } }),
    onSuccess: refresh,
  });
  const remind = useMutation({
    mutationFn: () => api(remindSigners, { params: { id: projectId ?? '', key: stepKey ?? '' } }),
    onSuccess: () => {
      setDialog(null);
      void refresh();
    },
  });
  const busy = done.isPending || read.isPending;
  const error = done.error ?? read.error;
  const hideError = confirming !== null || (dialog === 'late' && isDeviationRequired(done.error));
  const closeConfirm = () => {
    setConfirming(null);
    done.reset();
  };

  const small = { size: 'xs', variant: 'outline' } as const;
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap gap-1">
        {taskId && has('done') && (
          <Button {...small} disabled={busy} onClick={() => setConfirming('done')}>
            {t('actions.done')}
          </Button>
        )}
        {taskId && has('more_time') && (
          <Button {...small} onClick={() => setDialog('time')}>
            {t('actions.more_time')}
          </Button>
        )}
        {projectId && stepKey && has('remind') && (
          <Button {...small} onClick={() => setDialog('remind')}>
            {t('actions.remind')}
          </Button>
        )}
        {requestId && has('sign') && (
          <Button {...small} onClick={() => setDialog('sign')}>
            {t('actions.sign')}
          </Button>
        )}
        {requestId && has('return') && (
          <Button {...small} onClick={() => setDialog('return')}>
            {t('actions.return')}
          </Button>
        )}
        {notificationId && has('mark_read') && (
          <Button {...small} disabled={busy} onClick={() => read.mutate()}>
            {t('actions.mark_read')}
          </Button>
        )}
        {taskId && has('reassign') && (
          <Button {...small} onClick={() => setDialog('assign')}>
            {t('actions.reassign')}
          </Button>
        )}
        {row.link && has('open') && (
          <Button {...small} asChild>
            <Link href={row.link}>{t('actions.open')}</Link>
          </Button>
        )}
      </div>
      {!hideError && <ProblemMessage error={error} />}

      {taskId && has('reassign') && (
        <AssignTaskDialog
          taskId={taskId}
          title={row.title}
          open={dialog === 'assign'}
          onOpenChange={(open) => !open && setDialog(null)}
        />
      )}
      {taskId && (
        <>
          <TaskConfirm
            action={confirming}
            title={row.title}
            pending={done.isPending}
            error={done.error}
            onConfirm={() => done.mutate()}
            onClose={closeConfirm}
          />
          <RecordDeviationDialog
            open={dialog === 'late' || dialog === 'time'}
            onOpenChange={(open) => !open && setDialog(null)}
            tasks={[{ id: taskId, title: row.title }]}
            intro={dialog === 'late' ? t('lateIntro') : undefined}
            onRecorded={() => {
              if (dialog === 'late') setConfirming('done');
            }}
          />
        </>
      )}
      {projectId && stepKey && has('remind') && (
        <ConfirmDialog
          open={dialog === 'remind'}
          onOpenChange={(open) => {
            if (!open) {
              setDialog(null);
              remind.reset();
            }
          }}
          title={tWait('confirmTitle', { step: stepKey })}
          text={tWait('confirmText', {
            names: String(row.cells.waitingOn ?? ''),
            step: stepKey,
          })}
          confirmLabel={tWait('remind')}
          onConfirm={() => remind.mutate()}
          pending={remind.isPending}
          error={remind.error}
        />
      )}
      {requestId && (
        <>
          <SignRequestDialog
            open={dialog === 'sign'}
            onOpenChange={(open) => !open && setDialog(null)}
            requestId={requestId}
            title={row.title}
            link={row.link}
            meaning={String(row.cells.row ?? '')}
          />
          <ReturnRequestDialog
            open={dialog === 'return'}
            onOpenChange={(open) => !open && setDialog(null)}
            requestId={requestId}
            title={row.title}
          />
        </>
      )}
    </div>
  );
}
