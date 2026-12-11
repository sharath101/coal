'use client';

import {
  ApiError,
  ROUTE_NAME_MAX,
  TEAM,
  buildRoute,
  changeRoute,
  editsOf,
  putBackEdit,
  routeChanges,
  routeProblems,
  specialRules,
  stepLabel,
  takeOff,
  takenOff,
  withStep,
  type RouteChange,
  type RouteEdits,
  type RouteSetup,
  type StepDefinition,
  type StepEdit,
} from '@coal/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowLeft, ArrowUp, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ProblemMessage } from '@/components/problem-message';
import { RouteStepDialog, useProblemText, type StepBox } from '@/components/route-step-dialog';
import { Pill } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { queryKeys, useRouteSetup } from '@/lib/queries';
import { forget, keep, readKept } from '@/lib/route-working-copy';

/**
 * The route this page sets up. Underneath, a route is named by its key and the same rules serve
 * any process; what Jayon sees is their R&D route, and no way to make another.
 */
const ROUTE = 'rnd-route';

/**
 * The route page (docs/route-page.md#the-page): the steps a new project goes through, stage by
 * stage, with who does and signs each and what each starts after. The admin changes a step, adds
 * one, takes one off or puts it back, moves a step in its stage's list and renames a stage. Every
 * change is checked as it is made and goes into a working copy; nothing changes for anyone until
 * the admin puts the changes into use. It shows how the work is laid out, never the work.
 */
export default function RoutePage() {
  const t = useTranslations('setup.route');
  const setup = useRouteSetup(ROUTE);
  return (
    <div className="mx-auto grid w-full max-w-[60rem] content-start gap-6 px-4 pt-8 pb-36 sm:px-8 sm:pt-10">
      <Link
        href="/setup"
        className="flex w-fit items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground transition-colors duration-200 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30"
      >
        <ArrowLeft aria-hidden className="size-4" />
        {t('back')}
      </Link>
      <ProblemMessage error={setup.error} />
      {/* A new route in use starts the page afresh: a working copy belongs to the route it was made from. */}
      {setup.data && <RouteEditor key={setup.data.version} setup={setup.data} />}
    </div>
  );
}

function RouteEditor({ setup }: { setup: RouteSetup }) {
  const t = useTranslations('setup.route');
  const tConfirm = useTranslations('confirm.route');
  const queryClient = useQueryClient();
  const base = setup.route;
  const [kept] = useState(() => readKept(ROUTE, setup.version));
  const [edits, setEdits] = useState<RouteEdits>(() => kept.edits ?? editsOf(base));
  const [box, setBox] = useState<StepBox | null>(null);
  const [renaming, setRenaming] = useState<number | null>(null);
  const [confirming, setConfirming] = useState<'use' | 'discard' | null>(null);

  const changes = routeChanges(base, edits);
  const changed = changes.length > 0;
  useEffect(() => {
    if (changed) keep(ROUTE, setup.version, edits);
    else forget(ROUTE);
  }, [changed, edits, setup.version]);

  const put = useMutation({
    mutationFn: () =>
      api(changeRoute, { params: { key: ROUTE }, body: { basedOn: setup.version, edits } }),
    onSuccess: (next) => {
      forget(ROUTE);
      queryClient.setQueryData(queryKeys.routeSetup(ROUTE), next);
    },
    onError: (error) => {
      // Someone else changed the route meanwhile: show it as it is now.
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
        void queryClient.invalidateQueries({ queryKey: queryKeys.routeSetup(ROUTE) });
      }
    },
  });

  // Asked when the question opens: how many projects under way the changes reach. Numbers only.
  const reach = useQuery({
    queryKey: [...queryKeys.routeSetup(ROUTE), 'reach', setup.version, edits],
    queryFn: () =>
      api(changeRoute, {
        params: { key: ROUTE },
        query: { preview: 'true' },
        body: { basedOn: setup.version, edits },
      }),
    enabled: confirming === 'use',
    staleTime: 0,
    gcTime: 0,
  });

  const built = buildRoute(base, edits);
  const off = takenOff(base, edits);
  const kindOf = new Map(changes.flatMap((c) => ('step' in c ? [[c.step, c.type] as const] : [])));
  const roleName = (key: string) =>
    key === TEAM ? t('projectTeam') : (setup.roles.find((r) => r.key === key)?.name ?? key);
  const names = (keys: string[]) => keys.map(roleName).join(', ');
  const labels = (keys: string[]) => keys.map(stepLabel).join(', ');

  /** Swaps a step with the one listed before or after it in its stage. */
  const move = (key: string, by: -1 | 1) =>
    setEdits((all) => {
      const step = all.steps.find((s) => s.key === key) as StepEdit;
      const stage = all.steps.filter((s) => s.stage === step.stage);
      const other = stage[stage.indexOf(step) + by];
      if (!other) return all;
      return {
        ...all,
        steps: all.steps.map((s) => (s === step ? other : s === other ? step : s)),
      };
    });

  // The people a change touches: everyone who holds a role that a changed step names, before or after.
  const definitions = new Map<string, StepDefinition>(
    [...base.steps, ...(base.retired_steps ?? []), ...built.steps].map((s) => [s.key, s]),
  );
  const rolesTouched = new Set(
    changes.flatMap((c) => {
      if (!('step' in c)) return [];
      const before = base.steps.find((s) => s.key === c.step);
      const after = definitions.get(c.step);
      return [before, after].flatMap((s) =>
        s ? [...s.doers, ...(s.signer ? [s.signer] : [])] : [],
      );
    }),
  );
  const people = setup.roles
    .filter((r) => rolesTouched.has(r.key))
    .reduce((sum, r) => sum + r.people, 0);

  const changeText = (c: RouteChange): string => {
    switch (c.type) {
      case 'stage_renamed':
        return tConfirm('change.stage_renamed', { stage: c.stage, to: c.to });
      case 'order_changed':
        return tConfirm('change.order_changed');
      case 'step_changed':
        return tConfirm('change.step_changed', {
          step: stepLabel(c.step),
          name: c.name,
          fields: c.fields.map((f) => tConfirm(`field.${f}`)).join(', '),
        });
      default:
        return tConfirm(`change.${c.type}`, { step: stepLabel(c.step), name: c.name });
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-2">
          <h1 className="page-title">{base.name}</h1>
          <p className="max-w-[62ch] text-base text-muted-foreground">{t('intro')}</p>
        </div>
        <Button onClick={() => setBox({ kind: 'add' })}>
          <Plus aria-hidden />
          {t('add')}
        </Button>
      </div>

      {kept.dropped && <p className="well p-3.5 text-sm text-muted-foreground">{t('notKept')}</p>}

      {edits.stages.map((stage) => {
        const steps = edits.steps.filter((s) => s.stage === stage.no);
        return (
          <section key={stage.no} className="grid gap-3 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="section-title">{t('stage', { no: stage.no, name: stage.name })}</h2>
              <Button variant="ghost" size="sm" onClick={() => setRenaming(stage.no)}>
                {t('rename')}
              </Button>
            </div>
            {steps.length === 0 ? (
              <p className="empty-note">{t('noSteps')}</p>
            ) : (
              <ol className="grid gap-2.5">
                {steps.map((step, index) => {
                  const rules = specialRules(built, step.key);
                  const first = rules.some((rule) => rule.kind === 'first');
                  const waits = rules.flatMap((rule) =>
                    rule.kind === 'waits_for' ? [rule.name] : [],
                  );
                  const sendsTo = [...new Set(step.sendBack.flatMap((r) => r.to))];
                  const kind = kindOf.get(step.key);
                  const above = steps[index - 1];
                  const aboveIsFirst =
                    !!above && specialRules(built, above.key).some((rule) => rule.kind === 'first');
                  return (
                    <li
                      key={step.key}
                      className="surface flex flex-wrap items-start gap-4 p-4 sm:p-5"
                    >
                      <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-background font-heading text-[13px] font-bold">
                        {stepLabel(step.key)}
                      </span>
                      <div className="grid min-w-0 flex-1 gap-1">
                        <h3 className="flex flex-wrap items-center gap-2 font-heading text-base font-bold">
                          {step.name}
                          {step.checkpoint && <Pill tone="active">{t('checkpoint')}</Pill>}
                          {kind === 'step_added' && <Pill tone="good">{t('pillNew')}</Pill>}
                          {kind === 'step_put_back' && <Pill tone="good">{t('pillBack')}</Pill>}
                          {kind === 'step_changed' && (
                            <Pill tone="waiting">{t('pillChanged')}</Pill>
                          )}
                        </h3>
                        <p className="text-sm text-muted-foreground">
                          {[
                            t('doneBy', { doers: names(step.doers) }),
                            step.signer
                              ? t(step.allMustSign ? 'signedByAll' : 'signedBy', {
                                  signer: roleName(step.signer),
                                })
                              : t('nobodySigns'),
                            t('days', { days: step.days }),
                          ].join(' · ')}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {[
                            first
                              ? t('startsAtGo')
                              : step.startsAfter.length > 0
                                ? t('startsAfter', {
                                    count: step.startsAfter.length,
                                    steps: labels(step.startsAfter),
                                  })
                                : null,
                            waits.length > 0
                              ? t(step.startsAfter.length > 0 ? 'alsoWaitsFor' : 'waitsFor', {
                                  names: waits.join(', '),
                                })
                              : null,
                            sendsTo.length > 0
                              ? t('sendsBack', { count: sendsTo.length, steps: labels(sendsTo) })
                              : null,
                          ]
                            .filter((line) => line !== null)
                            .join(' · ')}
                        </p>
                      </div>
                      <span className="flex items-center gap-1">
                        {!first && (
                          <>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t('moveUp', { step: stepLabel(step.key) })}
                              title={t('moveUp', { step: stepLabel(step.key) })}
                              disabled={index === 0 || aboveIsFirst}
                              onClick={() => move(step.key, -1)}
                            >
                              <ArrowUp aria-hidden />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t('moveDown', { step: stepLabel(step.key) })}
                              title={t('moveDown', { step: stepLabel(step.key) })}
                              disabled={index === steps.length - 1}
                              onClick={() => move(step.key, 1)}
                            >
                              <ArrowDown aria-hidden />
                            </Button>
                          </>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setBox({ kind: 'change', step })}
                        >
                          {t('change')}
                        </Button>
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        );
      })}

      {off.length > 0 && (
        <section className="grid gap-2 pt-2 text-sm">
          <h2 className="section-title">{t('takenOffTitle')}</h2>
          <p className="text-muted-foreground">{t('takenOffNote')}</p>
          <ul className="grid gap-2">
            {off.map((step) => (
              <li key={step.key} className="surface flex items-center justify-between gap-3 p-4">
                <span className="font-medium">
                  {t('stepLine', { step: stepLabel(step.key), name: step.name })}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const back = putBackEdit(base, edits, step.key);
                    if (back) setBox({ kind: 'putBack', step: back });
                  }}
                >
                  {t('putBack')}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {changed && (
        <div className="fixed inset-x-0 bottom-0 z-40 px-4 pb-4 sm:px-8">
          <div className="surface mx-auto flex w-full max-w-[60rem] flex-wrap items-center justify-between gap-3 p-4 shadow-float">
            <div className="grid gap-0.5">
              <p className="font-heading text-base font-bold">
                {t('changes', { count: changes.length })}
              </p>
              <p className="text-xs text-muted-foreground">{t('kept')}</p>
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setConfirming('discard')}>
                {t('discard')}
              </Button>
              <Button onClick={() => setConfirming('use')}>{t('putIntoUse')}</Button>
            </div>
          </div>
        </div>
      )}

      {box && (
        <RouteStepDialog
          box={box}
          setup={setup}
          edits={edits}
          roleName={roleName}
          onSave={(step) => {
            setEdits(withStep(edits, step));
            setBox(null);
          }}
          onTakeOff={(key) => {
            setEdits(takeOff(base, edits, key));
            setBox(null);
          }}
          onClose={() => setBox(null)}
        />
      )}
      {renaming !== null && (
        <RenameStage
          no={renaming}
          setup={setup}
          edits={edits}
          onSave={(next) => {
            setEdits(next);
            setRenaming(null);
          }}
          onClose={() => setRenaming(null)}
        />
      )}
      <ConfirmDialog
        open={confirming === 'use'}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={tConfirm('useTitle', { count: changes.length })}
        text={tConfirm('useText')}
        confirmLabel={tConfirm('useYes')}
        pending={put.isPending}
        error={put.error}
        onConfirm={() => put.mutate()}
      >
        <div className="well grid max-h-56 gap-2 overflow-y-auto p-3.5 text-sm">
          <ul className="grid list-disc gap-1 pl-5">
            {changes.map((c) => (
              <li key={changeText(c)}>{changeText(c)}</li>
            ))}
          </ul>
          {/* Only a change to a step touches the people who do or sign it. */}
          {changes.some((c) => 'step' in c) && (
            <p className="text-muted-foreground">{tConfirm('usePeople', { people })}</p>
          )}
          <p className="text-muted-foreground">
            {reach.data?.reach
              ? [
                  tConfirm('reachNext', { count: reach.data.reach.next }),
                  ...(reach.data.reach.next > 0 && reach.data.reach.notReached > 0
                    ? [tConfirm('reachNot', { count: reach.data.reach.notReached })]
                    : []),
                ].join(' ')
              : reach.isError
                ? tConfirm('reachFailed')
                : tConfirm('reachLoading')}
          </p>
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirming === 'discard'}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={tConfirm('discardTitle')}
        text={tConfirm('discardText')}
        confirmLabel={tConfirm('discardYes')}
        destructive
        onConfirm={() => {
          setEdits(editsOf(base));
          setConfirming(null);
        }}
      />
    </>
  );
}

/** Renames a stage. The name is checked like every change: one line, not too long, its own. */
function RenameStage({
  no,
  setup,
  edits,
  onSave,
  onClose,
}: {
  no: number;
  setup: RouteSetup;
  edits: RouteEdits;
  onSave: (next: RouteEdits) => void;
  onClose: () => void;
}) {
  const t = useTranslations('setup.route');
  const id = useId();
  const problemText = useProblemText();
  const [name, setName] = useState(edits.stages.find((s) => s.no === no)?.name ?? '');
  const next: RouteEdits = {
    ...edits,
    stages: edits.stages.map((s) => (s.no === no ? { ...s, name: name.trim() } : s)),
  };
  const [problem] = routeProblems(setup.route, next, {
    roles: setup.roles.map((r) => r.key),
    everyoneSigns: setup.everyoneSigns,
  }).filter((p) => p.stage === no);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle className="text-xl font-bold">{t('renameTitle', { no })}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {t('renameHelp')}
        </DialogDescription>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!problem) onSave(next);
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor={`${id}-name`}>{t('fieldName')}</Label>
            <Input
              id={`${id}-name`}
              value={name}
              maxLength={ROUTE_NAME_MAX}
              onChange={(e) => setName(e.target.value)}
            />
            {problem && name.trim() !== '' && (
              <p role="alert" className="text-sm text-destructive">
                {problemText(problem)}
              </p>
            )}
          </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={!!problem}>
              {t('save')}
            </Button>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('cancel')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
