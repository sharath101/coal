'use client';

import {
  TASK_FILES_MAX,
  needsLateReason,
  reopenNeedsDate,
  reopenTask,
  updateTask,
  type TaskWants,
} from '@coal/shared';
import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { formatDate, todayIst } from '@/lib/format';
import { useRefreshWork } from '@/lib/queries';
import { ACCEPT_ALL, uploadFile } from '@/lib/upload';

/** What the boxes need to know of a task, whether it comes from a step or from the task list. */
export interface GivenTaskRef {
  id: string;
  title: string;
  wants: TaskWants;
  wantsDocument: { code: string; name: string } | null;
  dueOn: string | null;
}

/**
 * Marking work someone gave me done (P140): the document it asked for, a note for whoever gave it,
 * and, when it is past its date, why it is late. Nothing is sent until the person says yes.
 */
export function TaskDoneDialog({
  task,
  documentHref,
  open,
  onOpenChange,
}: {
  task: GivenTaskRef;
  /** Where the document it asked entries of is, when it has been started. */
  documentHref?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('stepTasks');
  const id = useId();
  const refreshWork = useRefreshWork();
  const [files, setFiles] = useState<File[]>([]);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const late = needsLateReason({ given: true, dueOn: task.dueOn }, todayIst());
  const needsFile = task.wants === 'document';
  const done = useMutation({
    mutationFn: async () => {
      const fileIds: string[] = [];
      for (const file of files) fileIds.push((await uploadFile(file)).id);
      return api(updateTask, {
        params: { id: task.id },
        body: {
          status: 'done',
          ...(note.trim() && { note }),
          ...(fileIds.length > 0 && { fileIds }),
          ...(late && { lateReason: reason }),
        },
      });
    },
    onSuccess: () => {
      onOpenChange(false);
      void refreshWork();
    },
  });
  const ready =
    (!needsFile || files.length > 0) &&
    files.length <= TASK_FILES_MAX &&
    (!late || reason.trim().length >= 3);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle className="text-lg font-semibold">{t('doneTitle')}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {t('doneText', { title: task.title })}
        </DialogDescription>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            done.mutate();
          }}
        >
          {task.wants === 'entries' && (
            <p className="text-sm">
              {t('doneEntries', { name: task.wantsDocument?.name ?? '' })}{' '}
              {documentHref && (
                <Link href={documentHref} className="underline underline-offset-2">
                  {t('openDocument')}
                </Link>
              )}
            </p>
          )}
          <div className="grid gap-2">
            <Label htmlFor={`${id}-files`}>{t(needsFile ? 'doneFile' : 'doneFileOptional')}</Label>
            <Input
              id={`${id}-files`}
              type="file"
              multiple
              accept={ACCEPT_ALL}
              required={needsFile}
              onChange={(e) => setFiles([...(e.target.files ?? [])])}
            />
            <p className="text-xs text-muted-foreground">
              {t('doneFileHint', { max: TASK_FILES_MAX })}
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-note`}>{t('doneNote')}</Label>
            <Textarea
              id={`${id}-note`}
              value={note}
              maxLength={1000}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          {late && task.dueOn && (
            <div className="grid gap-2">
              <Label htmlFor={`${id}-reason`}>
                {t('doneLate', { date: formatDate(task.dueOn) })}
              </Label>
              <Textarea
                id={`${id}-reason`}
                required
                minLength={3}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
          )}
          <ProblemMessage error={done.error} />
          <div className="flex gap-2">
            <Button type="submit" disabled={done.isPending || !ready}>
              {t('doneYes')}
            </Button>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('cancel')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Reopening finished work I gave: a comment the person sees, and a new date when the old one has passed. */
export function TaskReopenDialog({
  task,
  assignee,
  open,
  onOpenChange,
}: {
  task: GivenTaskRef;
  assignee: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('stepTasks');
  const id = useId();
  const refreshWork = useRefreshWork();
  const [comment, setComment] = useState('');
  const [dueOn, setDueOn] = useState('');
  const needsDate = reopenNeedsDate(task.dueOn, todayIst());
  const reopen = useMutation({
    mutationFn: () =>
      api(reopenTask, { params: { id: task.id }, body: { comment, ...(dueOn && { dueOn }) } }),
    onSuccess: () => {
      onOpenChange(false);
      void refreshWork();
    },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle className="text-lg font-semibold">{t('reopenTitle')}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {t('reopenText', { title: task.title, name: assignee })}
        </DialogDescription>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            reopen.mutate();
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor={`${id}-comment`}>{t('reopenComment')}</Label>
            <Textarea
              id={`${id}-comment`}
              required
              minLength={3}
              maxLength={500}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${id}-due`}>
              {needsDate
                ? t('reopenDue')
                : t('reopenDueKeep', { date: task.dueOn ? formatDate(task.dueOn) : '' })}
            </Label>
            <Input
              id={`${id}-due`}
              type="date"
              min={todayIst()}
              value={dueOn}
              required={needsDate}
              onChange={(e) => setDueOn(e.target.value)}
            />
          </div>
          <ProblemMessage error={reopen.error} />
          <div className="flex gap-2">
            <Button
              type="submit"
              disabled={reopen.isPending || comment.trim().length < 3 || (needsDate && !dueOn)}
            >
              {t('reopenYes')}
            </Button>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('cancel')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
