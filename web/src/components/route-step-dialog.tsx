'use client';

import {
  NEW_STEP_NUMBER,
  ROUTE_NAME_MAX,
  TEAM,
  buildRoute,
  routeProblems,
  sendBackChoices,
  specialRules,
  stageChoices,
  startsAfterChoices,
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

/** What the box is open for: a new step, a step on the route, or a taken-off step coming back. */
export type StepBox =
  { kind: 'add' } | { kind: 'change'; step: StepEdit } | { kind: 'putBack'; step: StepEdit };

const blank: StepEdit = {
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
 * neither a loop nor a wait on a later stage can be picked. Saving checks the whole route with the
 * change in it, and says what is wrong instead of saving. Nothing changes for anyone here: the
 * change goes into the page's working copy.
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
  onSave: (step: StepEdit) => void;
  onTakeOff: (key: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations('setup.route');
  const id = useId();
  const problemText = useProblemText();
  const specialText = useSpecialText();
  const base = setup.route;
  const original = box.kind === 'add' ? null : box.step;
  const [d, setD] = useState<StepEdit>(original ?? blank);
  const [found, setFound] = useState<RouteProblem[]>([]);
  const set = (patch: Partial<StepEdit>) => {
    setD((all) => ({ ...all, ...patch }));
    setFound([]);
  };

  const adding = box.kind === 'add';
  const key = d.key.trim();
  const live = new Set(edits.steps.map((s) => s.key));
  const used = new Set([
    ...base.steps.map((s) => s.key),
    ...(base.retired_steps ?? []).map((s) => s.key),
  ]);
  const numberProblem = !adding
    ? null
    : !NEW_STEP_NUMBER.test(key)
      ? t('numberInvalid')
      : live.has(key)
        ? t('numberTaken', { step: key })
        : used.has(key)
          ? t('numberUsedBefore', { step: key })
          : null;

  const draft: StepEdit = { ...d, key, name: d.name.trim() };
  const built = buildRoute(base, withStep(edits, draft));
  const rules = specialRules(built, draft.key);
  const first = rules.some((rule) => rule.kind === 'first');
  const stepName = new Map(edits.steps.map((s) => [s.key, s.name]));
  const order = edits.steps.map((s) => s.key);
  const inRouteOrder = (keys: string[]) =>
    [...keys].sort((a, b) => order.indexOf(a) - order.indexOf(b));

  // What may be chosen, and what is chosen that no longer may be (shown, so it can be unticked).
  const stages = [...new Set([...stageChoices(base, edits, draft), d.stage])].sort((a, b) => a - b);
  const mayStartAfter = startsAfterChoices(base, edits, draft);
  const startOptions = inRouteOrder([...new Set([...mayStartAfter, ...d.startsAfter])]);
  const maySendBack = sendBackChoices(base, edits, draft);
  const sendTo = [...new Set(d.sendBack.flatMap((r) => r.to))];
  const sendOptions = inRouteOrder([...new Set([...maySendBack, ...sendTo])]);
  const decides = d.sendBack[0]?.decidedBy ?? '';
  const setSendBack = (to: string[], decidedBy: string) =>
    set({ sendBack: to.length > 0 ? [{ to: inRouteOrder(to), decidedBy }] : [] });

  const blockers = box.kind === 'change' ? takeOffBlockers(base, edits, draft.key) : [];
  const ready =
    !numberProblem &&
    draft.name.length > 0 &&
    (first || d.doers.length > 0) &&
    (sendTo.length === 0 || decides !== '');

  const save = () => {
    const step: StepEdit = {
      ...draft,
      doers: inOrderOf(d.doers, original?.doers ?? []),
      startsAfter: original
        ? inOrderOf(inRouteOrder(d.startsAfter), original.startsAfter)
        : inRouteOrder(d.startsAfter),
      allMustSign: d.signer !== null && d.allMustSign,
    };
    const problems = routeProblems(base, withStep(edits, step), {
      roles: setup.roles.map((r) => r.key),
      everyoneSigns: setup.everyoneSigns,
    });
    if (problems.length > 0) setFound(problems);
    else onSave(step);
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
                step: stepLabel(draft.key),
              })}
        </DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t('help')}</DialogDescription>
        <form
          className="grid gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) save();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-[7rem_1fr]">
            {adding && (
              <div className="grid content-start gap-2">
                <Label htmlFor={`${id}-number`}>{t('fieldNumber')}</Label>
                <Input
                  id={`${id}-number`}
                  value={d.key}
                  maxLength={4}
                  autoComplete="off"
                  aria-describedby={`${id}-number-help`}
                  onChange={(e) => set({ key: e.target.value })}
                />
              </div>
            )}
            <div className={adding ? 'grid content-start gap-2' : 'grid gap-2 sm:col-span-2'}>
              <Label htmlFor={`${id}-name`}>{t('fieldName')}</Label>
              <Input
                id={`${id}-name`}
                value={d.name}
                maxLength={ROUTE_NAME_MAX}
                onChange={(e) => set({ name: e.target.value })}
              />
            </div>
            {adding && (
              <p id={`${id}-number-help`} className="text-xs text-muted-foreground sm:col-span-2">
                {key && numberProblem ? numberProblem : t('numberHelp')}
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
                </div>
                <div className="grid gap-2">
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
                {[...new Set(found.map(problemText))].map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={!ready}>
              {t('save')}
            </Button>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('cancel')}
            </Button>
            {box.kind === 'change' && blockers.length === 0 && (
              <Button
                type="button"
                variant="ghost"
                className="ml-auto text-bad-foreground"
                onClick={() => onTakeOff(draft.key)}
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
