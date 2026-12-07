'use client';

import { stepLabel, type DocumentSummary, type RouteView, type StepView } from '@coal/shared';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { AssignTaskDialog } from '@/components/assign-task-dialog';
import { AttachmentsAndSources } from '@/components/attachments-sources';
import { useConditionText } from '@/components/condition-text';
import { StepPrerequisites } from '@/components/prerequisites';
import { StepPeopleOfDocuments } from '@/components/step-documents';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { formatTime } from '@/lib/format';
import { useStepDetail } from '@/lib/queries';

const heading = 'group-label';

/**
 * Everything about a step that its card leaves out (P143): who does and signs it, all it waits
 * for, its prerequisites and decisions, the route's own tasks, earlier rounds, who prepares,
 * reviews and signs each document, and its attachments and sources. One box, opened by one button.
 */
export function StepMore({
  projectId,
  step,
  route,
  documents,
  onChanged,
  onOpenChange,
}: {
  projectId: string;
  step: StepView;
  route: RouteView;
  documents: DocumentSummary[];
  onChanged: () => void;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('step');
  const tTask = useTranslations('tasks');
  const conditionText = useConditionText(route);
  // The work being given to someone, or moved (P164).
  const [assigning, setAssigning] = useState<{ id: string; title: string } | null>(null);
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl text-sm">
        <DialogTitle className="text-xl font-bold">
          {t('moreTitle', { step: stepLabel(step.key), name: step.name })}
        </DialogTitle>
        <DialogDescription className="sr-only">{t('moreIntro')}</DialogDescription>

        <dl className="grid gap-2 sm:grid-cols-[9rem_1fr]">
          <dt className="text-muted-foreground">{t('doers')}</dt>
          <dd>{step.doers.map((d) => d.name).join(', ')}</dd>
          <dt className="text-muted-foreground">{t('signer')}</dt>
          <dd>{step.signer ? step.signer.name : t('noSigner')}</dd>
          {step.outside.length > 0 && (
            <>
              <dt className="text-muted-foreground">{t('outside')}</dt>
              <dd>{step.outside.join(', ')}</dd>
            </>
          )}
          {step.approvedBy.length > 0 && (
            <>
              <dt className="text-muted-foreground">{t('approvedByLabel')}</dt>
              <dd>{step.approvedBy.map((p) => p.name).join(', ')}</dd>
            </>
          )}
        </dl>

        {step.waitsFor.length > 0 && (
          <div className="grid gap-1">
            <h4 className={heading}>{t('waitsFor')}</h4>
            <ul className="list-disc pl-4">
              {step.waitsFor.map((c) => (
                <li key={conditionText(c)}>{conditionText(c)}</li>
              ))}
            </ul>
          </div>
        )}

        <StepPrerequisites
          projectId={projectId}
          stepKey={step.key}
          route={route}
          onChanged={onChanged}
        />

        {step.decisions.length > 0 && (
          <div className="grid gap-1">
            <h4 className={heading}>{t('decisions')}</h4>
            <ul className="grid gap-1">
              {step.decisions.map((d) => (
                <li key={d.key}>
                  <span className="font-medium">{d.name}</span>{' '}
                  <span className="text-muted-foreground">
                    · {d.by.name} ·{' '}
                    {d.answer
                      ? t('answeredWith', {
                          answer: d.options.find((o) => o.value === d.answer)?.name ?? d.answer,
                        })
                      : t('notAnswered')}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {step.tasks.length > 0 && (
          <div className="grid gap-1">
            <h4 className={heading}>{t('routeTasks')}</h4>
            <ul className="grid gap-0.5">
              {step.tasks.map((task) => {
                const unsigned = task.kind === 'sign' && !!step.withSigners;
                return (
                  <li key={task.id}>
                    {task.title} <span className="text-muted-foreground">→</span>{' '}
                    <span className="font-medium">
                      {task.assignee?.name ??
                        (task.assigners.length > 0
                          ? t('waitingFor', {
                              names: task.assigners.map((p) => p.name).join(', '),
                            })
                          : task.queueRole
                            ? t('queued', { role: task.queueRole.name })
                            : '')}
                    </span>
                    <span className="text-muted-foreground">
                      {' · '}
                      {unsigned ? t('notSignedYet') : tTask(`status.${task.status}` as never)}
                    </span>
                    {unsigned && (step.withSigners?.daysLate ?? 0) > 0 && (
                      <span className="ml-1 font-medium text-warning-foreground">
                        {t('daysLate', { count: step.withSigners?.daysLate ?? 0 })}
                      </span>
                    )}
                    {task.mayAssign && (
                      <Button
                        size="xs"
                        variant="outline"
                        className="ml-2"
                        onClick={() => setAssigning({ id: task.id, title: task.title })}
                      >
                        {t(task.assignee ? 'moveWork' : 'assignWork')}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {step.iteration > 1 && <EarlierIterations projectId={projectId} step={step} />}

        <StepPeopleOfDocuments
          plan={step.documents}
          hasRecord={documents.some((d) => d.type.kind === 'record')}
        />

        <AttachmentsAndSources projectId={projectId} target={{ stepKey: step.key }} defaultOpen />

        <div>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('moreClose')}
          </Button>
        </div>
        {assigning && (
          <AssignTaskDialog
            taskId={assigning.id}
            title={assigning.title}
            open
            onOpenChange={(next) => {
              if (!next) {
                setAssigning(null);
                onChanged();
              }
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Earlier iterations are history: never edited, with the reason a send-back closed each. */
function EarlierIterations({ projectId, step }: { projectId: string; step: StepView }) {
  const t = useTranslations('step');
  const tStatus = useTranslations('stepStatus');
  const detail = useStepDetail(projectId, step.key, true);
  const earlier = (detail.data?.iterations ?? []).filter((i) => i.iteration < step.iteration);
  if (earlier.length === 0) return null;
  return (
    <div className="grid gap-1">
      <h4 className={heading}>{t('iterations')}</h4>
      <ul className="grid gap-0.5">
        {earlier.map((i) => (
          <li key={i.iteration}>
            {t('iteration', { n: i.iteration })} · {tStatus(i.status)}
            {i.completedAt && <> · {formatTime(i.completedAt)}</>}
            {i.resetReason && <span className="text-muted-foreground"> · {i.resetReason}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
