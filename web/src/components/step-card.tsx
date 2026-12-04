'use client';

import {
  approveStep,
  createCorrectiveAction,
  decideStep,
  returnStep,
  sendBackStep,
  stepLabel,
  submitStep,
  type ActionResult,
  type DocumentSummary,
  type RouteView,
  type StepView,
} from '@coal/shared';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { ActionConfirm } from '@/components/action-confirm';
import { AskAiLink } from '@/components/ask-ai';
import { useConditionText } from '@/components/condition-text';
import { RecordDeviationDialog } from '@/components/deviation-dialog';
import { StepHealthBadge } from '@/components/health-badge';
import { PreviewPanel } from '@/components/preview-panel';
import { StepPrerequisites, canRecordAtStep } from '@/components/prerequisites';
import { ProblemMessage } from '@/components/problem-message';
import { RemindSigners, SignOffWaitText } from '@/components/remind-signers';
import { DocumentStatusBadge, Pill, StepStatusBadge } from '@/components/status-badge';
import { StepDocuments } from '@/components/step-documents';
import { StepMore } from '@/components/step-more';
import { StepTasks } from '@/components/step-tasks';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { selectClass } from '@/components/ui/select-class';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { isDeviationRequired } from '@/lib/deviation';
import { formatDate } from '@/lib/format';
import { useMe } from '@/lib/queries';
import { cn } from '@/lib/utils';

const OPEN = ['in_progress', 'in_review', 'returned'];
const OPEN_TASK = ['open', 'waiting'];
/** A step that is over: what it made is shown as it is, and nothing is asked of it any more. */
const FINISHED = ['approved', 'done', 'cancelled'];

type Panel = 'return' | 'sendBack' | 'corrective' | null;

/** What the person asked for, waiting for their yes. */
type Ask =
  | { kind: 'submit' | 'approve' }
  | { kind: 'decide'; decision: string; value: string; name: string; answer: string };

interface Props {
  projectId: string;
  step: StepView;
  route: RouteView;
  documents: DocumentSummary[];
  /** Opened and scrolled to, when a widget row or a link points at this step. */
  focused?: boolean;
  onChanged: () => void;
}

export function StepCard({ projectId, step, route, documents, focused = false, onChanged }: Props) {
  const t = useTranslations('step');
  const conditionText = useConditionText(route);
  const me = useMe();
  const params = { id: projectId, key: step.key };
  const [panel, setPanel] = useState<Panel>(null);
  const [text, setText] = useState('');
  const [target, setTarget] = useState(step.actions.sendBack[0] ?? '');
  const [preview, setPreview] = useState<ActionResult | null>(null);
  const [asked, setAsked] = useState<{ what: Ask; result: ActionResult } | null>(null);
  const [deviationFor, setDeviationFor] = useState<'banner' | 'submit' | null>(null);
  const [more, setMore] = useState(false);
  const card = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (focused) card.current?.scrollIntoView({ block: 'center' });
  }, [focused]);

  const done = () => {
    setPanel(null);
    setText('');
    setPreview(null);
    setAsked(null);
    onChanged();
  };
  // Submit, approve and answering a decision are never done by one click: the API says what
  // would happen, and the person confirms. A late step can't be submitted until someone says why,
  // so that is asked first, then the preview is shown again.
  const askWhyIfLate = (error: unknown) => {
    setAsked(null);
    if (isDeviationRequired(error)) setDeviationFor('submit');
  };
  const previewAsk = useMutation({
    mutationFn: (what: Ask) => {
      const query = { preview: 'true' } as const;
      switch (what.kind) {
        case 'submit':
          return api(submitStep, { params, query });
        case 'approve':
          return api(approveStep, { params, query });
        case 'decide':
          return api(decideStep, {
            params,
            query,
            body: { decision: what.decision, value: what.value },
          });
      }
    },
    onSuccess: (result, what) => setAsked({ what, result }),
    onError: askWhyIfLate,
  });
  const confirmAsk = useMutation({
    mutationFn: (what: Ask) => {
      switch (what.kind) {
        case 'submit':
          return api(submitStep, { params });
        case 'approve':
          return api(approveStep, { params });
        case 'decide':
          return api(decideStep, {
            params,
            body: { decision: what.decision, value: what.value },
          });
      }
    },
    onSuccess: done,
    onError: askWhyIfLate,
  });
  const giveBack = useMutation({
    mutationFn: () => api(returnStep, { params, body: { comment: text } }),
    onSuccess: done,
  });
  const sendBackBody = { to: target, reason: text };
  const previewSendBack = useMutation({
    mutationFn: () => api(sendBackStep, { params, query: { preview: 'true' }, body: sendBackBody }),
    onSuccess: setPreview,
  });
  const sendBack = useMutation({
    mutationFn: () => api(sendBackStep, { params, body: sendBackBody }),
    onSuccess: done,
  });
  const corrective = useMutation({
    mutationFn: () =>
      api(createCorrectiveAction, { params: { id: projectId }, body: { title: text, body: '' } }),
    onSuccess: done,
  });

  const mutations = [previewAsk, confirmAsk, giveBack, previewSendBack, sendBack, corrective];
  const busy = mutations.some((m) => m.isPending);
  const a = step.actions;
  const isOpen = OPEN.includes(step.status);
  const inReview = step.status === 'in_review';
  const needs = [
    ...(inReview ? step.approveNeeds : step.submitNeeds).map(conditionText),
    ...(inReview ? [] : step.documentNeeds),
  ];
  // The sign-off record is COAL's own, so what is handed in is the step's other documents.
  const handedIn = documents.filter((d) => d.type.kind !== 'record');
  const confirmText = asked ? wordsFor(asked.what, step, t) : { title: '', text: '', yes: '' };
  const stepName = (key: string) => route.steps.find((s) => s.key === key)?.name ?? key;
  // Whose reason it is: the step's open work tasks, mine first. The API refuses anyone who may not.
  const openTasks = step.tasks.filter((task) => OPEN_TASK.includes(task.status));
  const workTasks = openTasks.filter((task) => task.kind === 'work');
  const deviationTasks = (workTasks.length > 0 ? workTasks : openTasks)
    .toSorted(
      (x, y) => Number(y.assignee?.id === me.data?.id) - Number(x.assignee?.id === me.data?.id),
    )
    .map((task) => ({ id: task.id, title: task.title }));

  const actionable = step.decisions.filter((d) => a.decide.includes(d.key));
  const closePanel = () => {
    setPanel(null);
    setText('');
    setPreview(null);
  };

  return (
    <li
      ref={card}
      id={`step-${step.key}`}
      className={cn(
        'surface text-sm transition-shadow duration-300 ease-out-soft hover:shadow-card-hover',
        step.health === 'overdue' && 'ring-2 ring-red-500/70',
        step.health === 'at_risk' && 'ring-2 ring-amber-400/80',
        focused && step.health !== 'overdue' && step.health !== 'at_risk' && 'ring-2 ring-ring',
      )}
    >
      {step.needsDeviation && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-t-2xl bg-bad px-5 py-3 text-bad-foreground"
        >
          <p className="min-w-0 flex-1">{t('needsDeviation', { count: step.daysLate })}</p>
          <Button size="sm" variant="destructive" onClick={() => setDeviationFor('banner')}>
            {t('recordWhy')}
          </Button>
        </div>
      )}
      {step.withSigners && (
        <div
          role="status"
          className={cn(
            'flex flex-wrap items-center gap-3 rounded-t-2xl px-5 py-3',
            step.withSigners.daysLate > 0 ? 'bg-warning text-warning-foreground' : 'bg-muted',
          )}
        >
          <p className="min-w-0 flex-1">
            <SignOffWaitText wait={step.withSigners} />
          </p>
          {a.remind && (
            <RemindSigners projectId={projectId} stepKey={step.key} wait={step.withSigners} />
          )}
        </div>
      )}
      <details open={isOpen || focused || canRecordAtStep(route, step.key)} className="group">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 rounded-2xl px-5 py-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30">
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-background font-heading text-[13px] font-bold">
            {stepLabel(step.key)}
          </span>
          <span className="font-heading text-base font-bold">{step.name}</span>
          {step.checkpoint && (
            <span className="rounded-full bg-info px-2.5 py-0.5 text-xs font-semibold text-info-foreground">
              {t('checkpoint')}
            </span>
          )}
          <span className="ml-auto flex items-center gap-2">
            {step.iteration > 1 && (
              <span className="text-xs text-muted-foreground">
                {t('iteration', { n: step.iteration })}
              </span>
            )}
            {step.daysLate > 0 && (
              <span className="text-xs font-semibold text-bad-foreground">
                {t('daysLate', { count: step.daysLate })}
              </span>
            )}
            <StepHealthBadge health={step.health} quiet />
            {step.takenOff && <Pill tone="neutral">{t('takenOff')}</Pill>}
            {step.notNeeded ? (
              <Pill tone="neutral">{t('notNeeded')}</Pill>
            ) : (
              <StepStatusBadge status={step.status} />
            )}
          </span>
        </summary>

        {/* What a person needs to act: the dates, what holds the step, its documents, its tasks
            and its buttons. Everything else is behind "More about this step" (P143). */}
        <div className="grid gap-4 border-t px-5 py-4">
          {(step.notNeeded || step.takenOff) && (
            <p className="well p-3.5 text-sm text-muted-foreground">
              {t(step.notNeeded ? 'notNeededNote' : 'takenOffNote')}
            </p>
          )}
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <dl className="flex flex-wrap gap-x-6 gap-y-1">
              {step.plannedEnd && (
                <div className="flex gap-1.5">
                  <dt className="text-muted-foreground">{t('plannedEnd')}</dt>
                  <dd className="font-medium">
                    {step.plannedStart
                      ? `${formatDate(step.plannedStart)} → ${formatDate(step.plannedEnd)}`
                      : formatDate(step.plannedEnd)}
                  </dd>
                </div>
              )}
              {step.forecastEnd && (
                <div className="flex gap-1.5">
                  <dt className="text-muted-foreground">{t('forecastEnd')}</dt>
                  <dd className="font-medium">
                    {formatDate(step.forecastEnd)}
                    {step.daysLate > 0 && (
                      <span className="ml-2 text-bad-foreground">
                        {t('daysLate', { count: step.daysLate })}
                      </span>
                    )}
                  </dd>
                </div>
              )}
            </dl>
            <AskAiLink pin={{ projectId, stepKey: step.key }} />
          </div>

          {step.waitsFor.length > 0 && (
            <p className="text-muted-foreground">
              {t('waitsForLine', { list: step.waitsFor.map(conditionText).join('; ') })}
            </p>
          )}

          {isOpen && needs.length > 0 && (
            <div className="grid gap-1 rounded-xl bg-warning p-3.5 text-warning-foreground">
              <h4 className="text-xs font-semibold tracking-wide">{t('needs')}</h4>
              <ul className="list-disc pl-4">
                {needs.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            </div>
          )}

          <StepPrerequisites
            projectId={projectId}
            stepKey={step.key}
            route={route}
            onChanged={onChanged}
            only="actionable"
          />

          {actionable.length > 0 && (
            <div className="grid gap-3">
              <h4 className="group-label">{t('decisions')}</h4>
              {actionable.map((d) => (
                <div key={d.key} className="grid gap-1.5">
                  <p className="font-medium">{d.name}</p>
                  {d.answer && (
                    <p className="text-muted-foreground">
                      {t('answeredWith', {
                        answer: d.options.find((o) => o.value === d.answer)?.name ?? d.answer,
                      })}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {d.options.map((o) => (
                      <Button
                        key={o.value}
                        size="sm"
                        variant={o.value === d.answer ? 'default' : 'outline'}
                        disabled={busy}
                        onClick={() =>
                          previewAsk.mutate({
                            kind: 'decide',
                            decision: d.key,
                            value: o.value,
                            name: d.name,
                            answer: o.name,
                          })
                        }
                      >
                        {o.name}
                      </Button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          <StepDocuments
            projectId={projectId}
            stepKey={step.key}
            stepName={step.name}
            documents={documents}
            plan={step.documents}
            finished={FINISHED.includes(step.status)}
            canAdd={isOpen && step.status !== 'in_review'}
          />

          <StepTasks projectId={projectId} step={step} documents={documents} />

          <div className="flex flex-wrap gap-2">
            {a.submit && (
              <Button
                size="sm"
                disabled={busy || step.documentNeeds.length > 0}
                onClick={() => previewAsk.mutate({ kind: 'submit' })}
              >
                {step.signer ? t('submit') : t('markDone')}
              </Button>
            )}
            {a.approve && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => previewAsk.mutate({ kind: 'approve' })}
              >
                {t('approve')}
              </Button>
            )}
            {a.return && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setPanel('return')}
              >
                {t('return')}
              </Button>
            )}
            {a.sendBack.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setPanel('sendBack')}
              >
                {t('sendBack')}
              </Button>
            )}
            {a.correctiveActions && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setPanel('corrective')}
              >
                {t('raiseCorrective')}
              </Button>
            )}
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setMore(true)}>
              {t('more')}
            </Button>
          </div>

          {asked && (
            <ActionConfirm
              title={confirmText.title}
              text={confirmText.text}
              confirmLabel={confirmText.yes}
              preview={asked.result.preview}
              signs={asked.what.kind === 'approve' || asked.what.kind === 'decide'}
              busy={busy}
              error={confirmAsk.error}
              onConfirm={() => confirmAsk.mutate(asked.what)}
              onCancel={() => setAsked(null)}
            >
              {asked.what.kind === 'submit' && (
                <div className="grid gap-1">
                  <h5 className="group-label">{t('handedIn')}</h5>
                  {handedIn.length === 0 ? (
                    <p className="text-muted-foreground">{t('handedInNone')}</p>
                  ) : (
                    <ul className="grid gap-0.5">
                      {handedIn.map((doc) => (
                        <li key={doc.id} className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs">{doc.number}</span>
                          <span>{doc.title}</span>
                          <DocumentStatusBadge status={doc.status} rev={doc.approvedRev} />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </ActionConfirm>
          )}

          {/* Each of these asks for one thing, in a box with only that (P136). */}
          <Dialog open={panel === 'return'} onOpenChange={(next) => !next && closePanel()}>
            <DialogContent>
              <DialogTitle className="text-xl font-bold">{t('return')}</DialogTitle>
              <DialogDescription className="text-sm text-muted-foreground">
                {t('returnIntro')}
              </DialogDescription>
              <form
                className="grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  giveBack.mutate();
                }}
              >
                <Label htmlFor={`return-${step.key}`}>{t('returnComment')}</Label>
                <Textarea
                  id={`return-${step.key}`}
                  required
                  minLength={3}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
                <ProblemMessage error={giveBack.error} />
                <div className="flex gap-2">
                  <Button type="submit" disabled={busy || text.trim().length < 3}>
                    {t('confirmReturn')}
                  </Button>
                  <Button type="button" variant="ghost" onClick={closePanel}>
                    {t('cancel')}
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>

          <Dialog open={panel === 'corrective'} onOpenChange={(next) => !next && closePanel()}>
            <DialogContent>
              <DialogTitle className="text-xl font-bold">{t('raiseCorrective')}</DialogTitle>
              <DialogDescription className="text-sm text-muted-foreground">
                {t('correctiveIntro')}
              </DialogDescription>
              <form
                className="grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  corrective.mutate();
                }}
              >
                <Label htmlFor={`corrective-${step.key}`}>{t('correctiveTitle')}</Label>
                <Input
                  id={`corrective-${step.key}`}
                  required
                  minLength={3}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
                <ProblemMessage error={corrective.error} />
                <div className="flex gap-2">
                  <Button type="submit" disabled={busy || text.trim().length < 3}>
                    {t('raise')}
                  </Button>
                  <Button type="button" variant="ghost" onClick={closePanel}>
                    {t('cancel')}
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>

          <Dialog open={panel === 'sendBack'} onOpenChange={(next) => !next && closePanel()}>
            <DialogContent>
              <DialogTitle className="text-xl font-bold">{t('sendBack')}</DialogTitle>
              <DialogDescription className="text-sm text-muted-foreground">
                {t('sendBackIntro')}
              </DialogDescription>
              <form
                className="grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (preview) sendBack.mutate();
                  else previewSendBack.mutate();
                }}
              >
                <div className="grid gap-2">
                  <Label htmlFor={`target-${step.key}`}>{t('sendBackTo')}</Label>
                  <select
                    id={`target-${step.key}`}
                    className={selectClass}
                    value={target}
                    onChange={(e) => {
                      setTarget(e.target.value);
                      setPreview(null);
                    }}
                  >
                    {a.sendBack.map((key) => (
                      <option key={key} value={key}>
                        {stepLabel(key)} · {stepName(key)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor={`reason-${step.key}`}>{t('sendBackReason')}</Label>
                  <Textarea
                    id={`reason-${step.key}`}
                    required
                    minLength={3}
                    value={text}
                    onChange={(e) => {
                      setText(e.target.value);
                      setPreview(null);
                    }}
                  />
                </div>
                {preview && (
                  <div className="grid gap-2">
                    <p className="text-muted-foreground">{t('resetPreview')}</p>
                    <PreviewPanel preview={preview.preview} />
                  </div>
                )}
                <ProblemMessage error={previewSendBack.error ?? sendBack.error} />
                <div className="flex gap-2">
                  <Button
                    type="submit"
                    variant={preview ? 'destructive' : 'default'}
                    disabled={busy || text.trim().length < 3 || !target}
                  >
                    {preview ? t('confirmSendBack') : t('previewSendBack')}
                  </Button>
                  <Button type="button" variant="ghost" onClick={closePanel}>
                    {t('cancel')}
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>

          <ProblemMessage error={previewAsk.error} />
        </div>
      </details>
      {more && (
        <StepMore
          projectId={projectId}
          step={step}
          route={route}
          documents={documents}
          onChanged={onChanged}
          onOpenChange={setMore}
        />
      )}
      <RecordDeviationDialog
        open={deviationFor !== null}
        onOpenChange={(open) => !open && setDeviationFor(null)}
        tasks={deviationTasks}
        intro={deviationFor === 'submit' ? t('lateBeforeSubmit') : undefined}
        onRecorded={() => {
          onChanged();
          if (deviationFor === 'submit') previewAsk.mutate({ kind: 'submit' });
        }}
      />
    </li>
  );
}

/** What the confirmation says for each thing a person can ask of a step. */
function wordsFor(
  what: Ask,
  step: StepView,
  t: ReturnType<typeof useTranslations<'step'>>,
): { title: string; text: string; yes: string } {
  switch (what.kind) {
    case 'submit':
      return step.signer
        ? {
            title: t('submitConfirmTitle', { key: step.key }),
            text: t('submitConfirmText', { signer: step.signer.name }),
            yes: t('confirmSubmit'),
          }
        : {
            title: t('doneConfirmTitle', { key: step.key }),
            text: t('doneConfirmText'),
            yes: t('confirmDone'),
          };
    case 'approve':
      return {
        title: t('approveConfirmTitle', { key: step.key }),
        text: t('approveConfirmText'),
        yes: t('confirmApprove'),
      };
    case 'decide':
      return {
        title: t('decideConfirmTitle', { name: what.name }),
        text: t('decideConfirmText', { answer: what.answer }),
        yes: t('confirmDecide', { answer: what.answer }),
      };
  }
}
