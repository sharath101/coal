'use client';

import {
  NEW_STEP_NUMBER,
  ROUTE_NAME_MAX,
  TEAM,
  buildRoute,
  renumber,
  routeProblems,
  sendBackChoices,
  specialRules,
  stageLimits,
  startsAfterChoices,
  stepId,
  stepLabel,
  takeOffBlockers,
  withStep,
  type RouteEdits,
  type RouteProblem,
  type RouteSetup,
  type SpecialRule,
  type StepEdit,
} from '@coal/shared';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { selectClass } from '@/components/ui/select-class';

/**
 * What the box is open for: a new step, a step on the route, or a taken-off step that can't come
 * back as it was, with why.
 */
export type StepBox =
  | { kind: 'add' }
  | { kind: 'change'; step: StepEdit }
  | { kind: 'putBack'; step: StepEdit; problems: RouteProblem[] };

const blank: Omit<StepEdit, 'id'> = {
  key: '',
  name: '',
  stage: 1,
  doers: [],
  signer: null,
  allMustSign: false,
  checkpoint: false,
  days: 5,
  startsAfter: [],
  sendBack: [],
};

/** Which step a new one is, for good. Never shown: people know a step by its number. */
function newStepId(taken: Set<string>): string {
  for (;;) {
    const id = `s-${Math.random().toString(36).slice(2, 12)}`;
    if (!taken.has(id)) return id;
  }
}

const toggled = (list: string[], key: string) =>
  list.includes(key) ? list.filter((x) => x !== key) : [...list, key];

/** The same things in the order they were in before, so nothing reads as changed that was not. */
const inOrderOf = (now: string[], was: string[]) =>
  now.length === was.length && now.every((x) => was.includes(x)) ? was : now;

/** The words for a problem with the route, as the admin reads them. */
export function useProblemText() {
  const t = useTranslations('setup.route');
  return (p: RouteProblem): string =>
    t(`problems.${p.code}`, {
      step: p.step ? stepLabel(p.step) : '',
      other: p.other ? stepLabel(p.other) : '',
      stage: p.stage ?? 0,
      steps: (p.steps ?? []).map(stepLabel).join(', '),
      detail: p.detail ?? '',
      why: p.reason ? t(`protected.${p.reason}`) : '',
    });
}

/** The words for something a step carries that the page only shows. */
export function useSpecialText() {
  const t = useTranslations('setup.route.special');
  return (rule: SpecialRule): string =>
    t(rule.kind, {
      name: 'name' in rule ? rule.name : '',
      names: 'names' in rule ? rule.names.join(', ') : '',
    });
}

/**
 * Adds or changes a step of the route (docs/route-page.md). It offers only what the rules allow:
 * a step may start after the steps of its stage or an earlier one that do not come after it, so
 * neither a loop nor a wait on a later stage can be picked. Save can always be pressed: it checks
 * the whole route with the change in it, and says in red everything that is wrong instead of
 * saving. Nothing changes for anyone here: the change goes into the page's working copy.
 *
 * A step is told by a hidden id, so its number is only what people call it: a step that is not in
 * use yet can be given any number no step on the route has, one that was taken off included.
 */
export function RouteStepDialog({
  box,
  setup,
  edits,
  roleName,
  onSave,
  onTakeOff,
  onClose,
}: {
  box: StepBox;
  setup: RouteSetup;
  /** The working copy the change is checked against. */
  edits: RouteEdits;
  roleName: (key: string) => string;
  /** The working copy with the step in it, already checked. */
  onSave: (next: RouteEdits) => void;
  /** Takes the step off. Answers what stops it, or nothing when it was done. */
  onTakeOff: (id: string) => RouteProblem[];
  onClose: () => void;
}) {
  const t = useTranslations('setup.route');
  const id = useId();
  const problemText = useProblemText();
  const specialText = useSpecialText();
  const base = setup.route;
  const original = box.kind === 'add' ? null : box.step;
  const everyStep = [...base.steps, ...(base.retired_steps ?? [])];
  const [d, setD] = useState<StepEdit>(
    () =>
      original ?? {
        ...blank,
        id: newStepId(new Set([...everyStep.map(stepId), ...edits.steps.map((s) => s.id)])),
      },
  );
  const [found, setFound] = useState<RouteProblem[]>(box.kind === 'putBack' ? box.problems : []);
  const set = (patch: Partial<StepEdit>) => {
    setD((all) => ({ ...all, ...patch }));
    setFound([]);
  };

  // A step the route has, or had, keeps its number. One made here can still be given another.
  const numberFixed = everyStep.some((step) => stepId(step) === d.id);
  const key = d.key.trim();
  const numberFree =
    numberFixed ||
    (NEW_STEP_NUMBER.test(key) && !edits.steps.some((s) => s.id !== d.id && s.key === key));
  // What the choices are worked out from: the working copy with this step under its number, or,
  // while the number typed can't be used, under the one it had.
  const ground = numberFree ? renumber(edits, d.id, key) : edits;
  const draft: StepEdit = {
    ...d,
    key: numberFree ? key : (original?.key ?? '?'),
    name: d.name.trim(),
  };
  const built = buildRoute(base, withStep(ground, draft));
  const rules = specialRules(built, draft.key);
  const first = rules.some((rule) => rule.kind === 'first');
  const stepName = new Map(ground.steps.map((s) => [s.key, s.name]));
  const order = ground.steps.map((s) => s.key);
  const inRouteOrder = (keys: string[]) =>
    [...keys].sort((a, b) => order.indexOf(a) - order.indexOf(b));

  // What may be chosen, and what is chosen that no longer may be (shown, so it can be unticked).
  const limits = stageLimits(base, ground, draft);
  const stages = [...new Set([...limits.stages, d.stage])].sort((a, b) => a - b);
  const stageNos = base.stages.map((s) => s.no);
  const heldFrom = Math.min(...limits.stages) > Math.min(...stageNos) ? limits.notBefore : [];
  const heldTo = Math.max(...limits.stages) < Math.max(...stageNos) ? limits.notAfter : [];
  const mayStartAfter = startsAfterChoices(base, ground, draft);
  const startOptions = inRouteOrder([...new Set([...mayStartAfter, ...d.startsAfter])]);
  const maySendBack = sendBackChoices(base, ground, draft);
  const sendTo = [...new Set(d.sendBack.flatMap((r) => r.to))];
  const sendOptions = inRouteOrder([...new Set([...maySendBack, ...sendTo])]);
  const decides = d.sendBack[0]?.decidedBy ?? '';
  const setSendBack = (to: string[], decidedBy: string) =>
    set({ sendBack: to.length > 0 ? [{ to: inRouteOrder(to), decidedBy }] : [] });

  const blockers = box.kind === 'change' ? takeOffBlockers(base, ground, d.id) : [];

  const save = () => {
    const step: StepEdit = {
      ...d,
      key,
      name: d.name.trim(),
      doers: inOrderOf(d.doers, original?.doers ?? []),
      startsAfter: original
        ? inOrderOf(inRouteOrder(d.startsAfter), original.startsAfter)
        : inRouteOrder(d.startsAfter),
      allMustSign: d.signer !== null && d.allMustSign,
    };
    const next = withStep(renumber(edits, step.id, step.key), step);
    const problems = routeProblems(base, next, {
      roles: setup.roles.map((r) => r.key),
      everyoneSigns: setup.everyoneSigns,
    });
    if (problems.length > 0) setFound(problems);
    else onSave(next);
  };

  /** A reason in the box's own words where it is about this step, so it reads without its number. */
  const reason = (p: RouteProblem): string => {
    if (p.step === key) {
      if (p.code === 'number_invalid') return t('numberInvalid');
      if (p.code === 'number_taken') return t('numberTaken', { step: key });
      if (p.code === 'name_invalid') return t('nameNeeded');
      if (p.code === 'no_doer') return t('doerNeeded');
      if (p.code === 'send_back_no_decider') return t('deciderNeeded');
    }
    return problemText(p);
  };

  const label = (step: string) =>
    t('stepLine', { step: stepLabel(step), name: stepName.get(step) ?? '' });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle className="text-xl font-bold">
          {box.kind === 'add'
            ? t('addTitle')
            : t(box.kind === 'putBack' ? 'putBackTitle' : 'changeTitle', {
                step: stepLabel(original?.key ?? ''),
              })}
        </DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t('help')}</DialogDescription>
        <form
          className="grid gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-[7rem_1fr]">
            {!numberFixed && (
              <div className="grid content-start gap-2">
                <Label htmlFor={`${id}-number`}>{t('fieldNumber')}</Label>
                <Input
                  id={`${id}-number`}
                  value={d.key}
                  maxLength={4}
                  autoComplete="off"
                  aria-describedby={`${id}-number-help`}
                  onChange={(e) => set({ key: e.target.value.trim().toLowerCase() })}
                />
              </div>
            )}
            <div className={numberFixed ? 'grid gap-2 sm:col-span-2' : 'grid content-start gap-2'}>
              <Label htmlFor={`${id}-name`}>{t('fieldName')}</Label>
              <Input
                id={`${id}-name`}
                value={d.name}
                maxLength={ROUTE_NAME_MAX}
                onChange={(e) => set({ name: e.target.value })}
              />
            </div>
            {numberFixed ? (
              !first && (
                <p className="text-xs text-muted-foreground sm:col-span-2">
                  {t('numberFixed', { step: stepLabel(d.key) })}
                </p>
              )
            ) : (
              <p id={`${id}-number-help`} className="text-xs text-muted-foreground sm:col-span-2">
                {t('numberHelp')}
              </p>
            )}
          </div>

          {first ? (
            <p className="well p-3.5 text-sm text-muted-foreground">{t('firstOnly')}</p>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-2">
                  <Label htmlFor={`${id}-stage`}>{t('fieldStage')}</Label>
                  <select
                    id={`${id}-stage`}
                    className={selectClass}
                    value={d.stage}
                    onChange={(e) => set({ stage: Number(e.target.value) })}
                  >
                    {stages.map((no) => (
                      <option key={no} value={no}>
                        {t('stage', {
                          no,
                          name: edits.stages.find((s) => s.no === no)?.name ?? '',
                        })}
                      </option>
                    ))}
                  </select>
                  {heldFrom.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {t('stageNotBefore', {
                        count: heldFrom.length,
                        steps: heldFrom.map(stepLabel).join(', '),
                      })}
                    </p>
                  )}
                  {heldTo.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {t('stageNotAfter', {
                        count: heldTo.length,
                        steps: heldTo.map(stepLabel).join(', '),
                      })}
                    </p>
                  )}
                </div>
                <div className="grid content-start gap-2">
                  <Label htmlFor={`${id}-days`}>{t('fieldDays')}</Label>
                  <Input
                    id={`${id}-days`}
                    type="number"
                    min={0}
                    max={365}
                    value={d.days}
                    onChange={(e) =>
                      set({ days: Math.min(365, Math.max(0, Math.round(Number(e.target.value)))) })
                    }
                  />
                </div>
              </div>

              <fieldset className="grid gap-2">
                <legend className="mb-2 text-sm font-medium">{t('fieldDoers')}</legend>
                <div className="well grid max-h-48 gap-1.5 overflow-y-auto p-3.5 sm:grid-cols-2">
                  {[...setup.roles.map((r) => r.key), TEAM].map((role) => (
                    <label key={role} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="doers"
                        className="size-4"
                        checked={d.doers.includes(role)}
                        onChange={() => set({ doers: toggled(d.doers, role) })}
                      />
                      {roleName(role)}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="grid gap-2">
                <Label htmlFor={`${id}-signer`}>{t('fieldSigner')}</Label>
                <select
                  id={`${id}-signer`}
                  className={selectClass}
                  value={d.signer ?? ''}
                  onChange={(e) => set({ signer: e.target.value || null })}
                >
                  <option value="">{t('signerNobody')}</option>
                  {setup.roles.map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.name}
                    </option>
                  ))}
                </select>
                {d.signer && setup.everyoneSigns.includes(d.signer) && (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={d.allMustSign}
                      onChange={() => set({ allMustSign: !d.allMustSign })}
                    />
                    {t('allMustSign')}
                  </label>
                )}
                {d.signer === 'board' && (
                  <p className="text-xs text-muted-foreground">{t('boardSigns')}</p>
                )}
                {d.signer && (
                  <div className="grid gap-1">
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="size-4"
                        checked={d.checkpoint}
                        onChange={() => set({ checkpoint: !d.checkpoint })}
                      />
                      {t('fieldCheckpoint')}
                    </label>
                    {d.checkpoint && (
                      <p className="pl-6 text-xs text-muted-foreground">{t('checkpointHelp')}</p>
                    )}
                  </div>
                )}
              </div>

              <fieldset className="grid gap-2">
                <legend className="mb-1 text-sm font-medium">{t('fieldStartsAfter')}</legend>
                <p className="text-xs text-muted-foreground">{t('startsAfterHelp')}</p>
                {startOptions.length === 0 ? (
                  <p className="well p-3.5 text-sm text-muted-foreground">{t('startsAfterNone')}</p>
                ) : (
                  <div className="well grid max-h-48 gap-1.5 overflow-y-auto p-3.5">
                    {startOptions.map((step) => (
                      <label key={step} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          name="startsAfter"
                          className="size-4"
                          checked={d.startsAfter.includes(step)}
                          onChange={() => set({ startsAfter: toggled(d.startsAfter, step) })}
                        />
                        <span>
                          {label(step)}
                          {!mayStartAfter.includes(step) && (
                            <span className="text-bad-foreground"> · {t('notAllowedHere')}</span>
                          )}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>

              <fieldset className="grid gap-2">
                <legend className="mb-1 text-sm font-medium">{t('fieldSendBack')}</legend>
                <p className="text-xs text-muted-foreground">{t('sendBackHelp')}</p>
                {sendOptions.length === 0 ? (
                  <p className="well p-3.5 text-sm text-muted-foreground">{t('sendBackNone')}</p>
                ) : (
                  <div className="well grid max-h-40 gap-1.5 overflow-y-auto p-3.5">
                    {sendOptions.map((step) => (
                      <label key={step} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          name="sendBack"
                          className="size-4"
                          checked={sendTo.includes(step)}
                          onChange={() => setSendBack(toggled(sendTo, step), decides)}
                        />
                        <span>
                          {label(step)}
                          {!maySendBack.includes(step) && (
                            <span className="text-bad-foreground"> · {t('notAllowedHere')}</span>
                          )}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
                {sendTo.length > 0 && (
                  <div className="grid gap-2">
                    <Label htmlFor={`${id}-decides`}>{t('fieldDecides')}</Label>
                    <select
                      id={`${id}-decides`}
                      className={selectClass}
                      value={decides}
                      onChange={(e) => setSendBack(sendTo, e.target.value)}
                    >
                      <option value="">{t('decidesPick')}</option>
                      {setup.roles.map((r) => (
                        <option key={r.key} value={r.key}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </fieldset>
            </>
          )}

          {rules.filter((rule) => rule.kind !== 'first').length > 0 && (
            <div className="well grid gap-1.5 p-3.5 text-sm">
              <h3 className="group-label">{t('specialTitle')}</h3>
              <ul className="list-disc pl-5">
                {rules
                  .filter((rule) => rule.kind !== 'first')
                  .map((rule) => (
                    <li key={specialText(rule)}>{specialText(rule)}</li>
                  ))}
              </ul>
              <p className="text-xs text-muted-foreground">{t('specialHelp')}</p>
            </div>
          )}

          {found.length > 0 && (
            <div role="alert" className="grid gap-1 text-sm text-destructive">
              <ul className="grid gap-1">
                {[...new Set(found.map(reason))].map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit">{t('save')}</Button>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('cancel')}
            </Button>
            {box.kind === 'change' && blockers.length === 0 && (
              <Button
                type="button"
                variant="ghost"
                className="ml-auto text-bad-foreground"
                onClick={() => {
                  const problems = onTakeOff(d.id);
                  if (problems.length > 0) setFound(problems);
                }}
              >
                {t('takeOff')}
              </Button>
            )}
          </div>
          {box.kind === 'change' && blockers.length > 0 && !first && (
            <p className="text-xs text-muted-foreground">
              {t('cannotTakeOff')} {blockers.map((reason) => t(`protected.${reason}`)).join(' ')}
            </p>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
