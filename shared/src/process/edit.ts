import { z } from 'zod';
import {
  StepId,
  StepKey,
  TEAM,
  directInputs,
  stepId,
  stepOf,
  validateRoute,
  type Condition,
  type RouteDefinition,
  type StepDefinition,
} from './definition';

/**
 * Changing a route on the route page (docs/route-page.md). The page sends only what may be
 * changed there (`RouteEdits`); `buildRoute` makes the next version from the latest one, so
 * everything else a route says is carried as it is. The rules are pure, so the page checks each
 * change as it is made and the backend checks the same rules again before a change is put into use.
 *
 * A step is told apart by its **id**, never by its number (P166). An id the route already has is
 * that step: what the page cannot change about it is carried, and its number stays. An id the
 * route does not have is a new step, with nothing carried, whatever its number: so step 2 can be
 * taken off and another step made step 2. What a step starts after and sends work back to is
 * said by number, as people say it.
 */

/** What may be changed about a step on the route page. */
export const StepEdit = z.strictObject({
  /** Which step it is. A new step's is made by the page. */
  id: StepId,
  /** Its number. A step already on the route keeps it; a new step takes any free one. */
  key: StepKey,
  name: z.string().max(200),
  stage: z.number().int().min(1),
  doers: z.array(z.string().max(60)).max(30),
  signer: z.string().max(60).nullable(),
  allMustSign: z.boolean(),
  checkpoint: z.boolean(),
  days: z.number().int().min(0).max(365),
  /** The steps it starts after. What else it waits for (a prerequisite) is carried, not changed. */
  startsAfter: z.array(StepKey).max(60),
  sendBack: z
    .array(z.strictObject({ to: z.array(StepKey).min(1).max(60), decidedBy: z.string().max(60) }))
    .max(20),
});
export type StepEdit = z.infer<typeof StepEdit>;

/** The steps on the route, in the order they are listed, and the stages' names. */
export const RouteEdits = z.strictObject({
  stages: z
    .array(z.strictObject({ no: z.number().int().min(1), name: z.string().max(200) }))
    .min(1)
    .max(30),
  steps: z.array(StepEdit).min(1).max(300),
});
export type RouteEdits = z.infer<typeof RouteEdits>;

/** A new step's number: Jayon's way of numbering (17, 17a). Not 0, which is how the first step reads. */
export const NEW_STEP_NUMBER = /^[1-9][0-9]{0,2}[a-z]?$/;
export const ROUTE_NAME_MAX = 80;

/** What the page may change about a step. */
export type StepField =
  | 'name'
  | 'stage'
  | 'doers'
  | 'signer'
  | 'allMustSign'
  | 'checkpoint'
  | 'days'
  | 'startsAfter'
  | 'sendBack';

const STEP_FIELDS: readonly StepField[] = [
  'name',
  'stage',
  'doers',
  'signer',
  'allMustSign',
  'checkpoint',
  'days',
  'startsAfter',
  'sendBack',
];

const stepConditionKey = (c: Condition): StepKey | null =>
  'step_approved' in c ? c.step_approved : 'step_done' in c ? c.step_done : null;

const unique = <T>(items: T[]): T[] => [...new Set(items)];
const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

export function stepEditOf(step: StepDefinition): StepEdit {
  return {
    id: stepId(step),
    key: step.key,
    name: step.name,
    stage: step.stage,
    doers: [...step.doers],
    signer: step.signer,
    allMustSign: step.all_must_sign,
    checkpoint: step.checkpoint,
    days: step.default_days,
    startsAfter: step.starts_when.flatMap((c) => stepConditionKey(c) ?? []),
    sendBack: step.send_back.map((r) => ({ to: [...r.to], decidedBy: r.decided_by })),
  };
}

/** The part of a route the route page may change. */
export function editsOf(route: RouteDefinition): RouteEdits {
  return {
    stages: route.stages.map((s) => ({ no: s.no, name: s.name })),
    steps: route.steps.map(stepEditOf),
  };
}

const blankStep = (key: StepKey): StepDefinition => ({
  key,
  name: '',
  stage: 1,
  checkpoint: false,
  new: false,
  baseline: false,
  default_days: 0,
  doers: [],
  outside: [],
  signer: null,
  all_must_sign: false,
  done_at_go: false,
  starts_when: [],
  submit_requires: [],
  approve_requires: [],
  decisions: [],
  send_back: [],
  corrective_actions: false,
  tasks: [],
  assumptions: [],
});

/**
 * The route with the edits made. A step the route already has, told by its id, keeps everything
 * the page cannot change (its questions, its path, the prerequisites it waits for, what its
 * sign-off needs); a new step carries nothing. "Starts after" is written as the earlier step being
 * approved, or done where it has no sign-off, by the signers as they are after the edits. A step
 * left out of the edits is taken off the route and kept in `retired_steps`; one of those named in
 * the edits is put back.
 */
export function buildRoute(
  base: RouteDefinition,
  edits: RouteEdits,
  options: { version?: number } = {},
): RouteDefinition {
  const live = new Map(base.steps.map((s) => [stepId(s), s]));
  const retired = new Map((base.retired_steps ?? []).map((s) => [stepId(s), s]));
  const signerOf = new Map(edits.steps.map((s) => [s.key, s.signer]));
  const finished = (key: StepKey): Condition =>
    signerOf.get(key) ? { step_approved: key } : { step_done: key };
  const settle = (c: Condition): Condition => {
    const key = stepConditionKey(c);
    return key === null ? c : finished(key);
  };

  const build = (edit: StepEdit): StepDefinition => {
    const known = live.get(edit.id) ?? retired.get(edit.id);
    const prior = known ?? blankStep(edit.key);
    const startedAfter = prior.starts_when.flatMap((c) => stepConditionKey(c) ?? []);
    const carried = prior.starts_when.filter((c) => stepConditionKey(c) === null);
    return {
      ...prior,
      key: edit.key,
      // A step COAL started with has no id written: it is its number. A new step's is its own.
      ...(!known && edit.id !== edit.key && { id: edit.id }),
      name: edit.name,
      stage: edit.stage,
      doers: [...edit.doers],
      signer: edit.signer,
      all_must_sign: edit.signer !== null && edit.allMustSign,
      checkpoint: edit.checkpoint,
      default_days: edit.days,
      // Untouched, the conditions keep their order; changed, the steps come first.
      starts_when: sameList(startedAfter, edit.startsAfter)
        ? prior.starts_when.map(settle)
        : [...edit.startsAfter.map(finished), ...carried],
      submit_requires: prior.submit_requires.map(settle),
      approve_requires: prior.approve_requires.map(settle),
      send_back: edit.sendBack.map((r) => ({ to: [...r.to], decided_by: r.decidedBy })),
    };
  };

  const kept = new Set(edits.steps.map((s) => s.id));
  const names = new Map(edits.stages.map((s) => [s.no, s.name]));
  const takenOff = [
    ...(base.retired_steps ?? []).filter((s) => !kept.has(stepId(s))),
    ...base.steps.filter((s) => !kept.has(stepId(s))),
  ];
  const route: RouteDefinition = {
    ...base,
    version: options.version ?? base.version,
    stages: base.stages.map((s) => ({ ...s, name: names.get(s.no) ?? s.name })),
    run: { ...base.run, completed_when: settle(base.run.completed_when) },
    // A project lists its steps stage by stage, so the route keeps them so.
    steps: edits.steps.map(build).sort((a, b) => a.stage - b.stage),
  };
  if (takenOff.length > 0) route.retired_steps = takenOff;
  else delete route.retired_steps;
  return route;
}

/** What each step waits for, as the edits leave it: the steps, and what its carried rules name. */
function inputsOf(route: RouteDefinition): Map<StepKey, StepKey[]> {
  const keys = new Set(route.steps.map((s) => s.key));
  return new Map(
    route.steps.map((s) => [s.key, directInputs(route, s).filter((k) => keys.has(k))]),
  );
}

/** Every step that comes before `key`, directly or through other steps. */
function stepsBefore(inputs: Map<StepKey, StepKey[]>, key: StepKey): Set<StepKey> {
  const found = new Set<StepKey>();
  const queue = [...(inputs.get(key) ?? [])];
  while (queue.length > 0) {
    const current = queue.shift() as StepKey;
    if (found.has(current)) continue;
    found.add(current);
    queue.push(...(inputs.get(current) ?? []));
  }
  return found;
}

/** Every step that comes after `key`, directly or through other steps. */
function stepsAfter(inputs: Map<StepKey, StepKey[]>, key: StepKey): Set<StepKey> {
  const found = new Set<StepKey>();
  const queue = [key];
  while (queue.length > 0) {
    const current = queue.shift() as StepKey;
    for (const [step, waits] of inputs) {
      if (!found.has(step) && waits.includes(current)) {
        found.add(step);
        queue.push(step);
      }
    }
  }
  return found;
}

/** A loop in the steps, as the steps on it, or null: the steps must form a directed acyclic graph. */
function findLoop(inputs: Map<StepKey, StepKey[]>): StepKey[] | null {
  const done = new Set<StepKey>();
  const trail: StepKey[] = [];
  const visit = (key: StepKey): StepKey[] | null => {
    if (done.has(key)) return null;
    const at = trail.indexOf(key);
    if (at >= 0) return trail.slice(at);
    trail.push(key);
    for (const input of inputs.get(key) ?? []) {
      const loop = visit(input);
      if (loop) return loop;
    }
    trail.pop();
    done.add(key);
    return null;
  };
  for (const key of inputs.keys()) {
    const loop = visit(key);
    if (loop) return loop;
  }
  return null;
}

/** Why a step cannot be taken off the route: something the page cannot change depends on it. */
export type ProtectedReason =
  'first' | 'launch' | 'baseline' | 'prerequisite' | 'answer_used' | 'corrective' | 'drop_rule';

const conditionsOf = (step: StepDefinition): Condition[] => [
  ...step.starts_when,
  ...step.submit_requires,
  ...step.approve_requires,
];
const namesAnswerAt = (c: Condition, key: StepKey): boolean =>
  ('decision_equals' in c && c.decision_equals.step === key) ||
  ('decision_recorded' in c && c.decision_recorded.step === key);
const waitsForCorrective = (step: StepDefinition): boolean =>
  conditionsOf(step).some((c) => 'no_open_corrective_actions' in c);

function blockers(
  base: RouteDefinition,
  step: StepDefinition,
  others: StepDefinition[],
): ProtectedReason[] {
  const reasons: ProtectedReason[] = [];
  if (step.done_at_go) reasons.push('first');
  if (stepConditionKey(base.run.completed_when) === step.key) reasons.push('launch');
  if (step.baseline) reasons.push('baseline');
  if (base.milestones.some((m) => m.recorded_at === step.key)) reasons.push('prerequisite');
  if (
    others.some(
      (s) =>
        s.path?.decided_at.step === step.key ||
        conditionsOf(s).some((c) => namesAnswerAt(c, step.key)),
    ) ||
    namesAnswerAt(base.run.completed_when, step.key)
  ) {
    reasons.push('answer_used');
  }
  if (
    (step.corrective_actions && others.some(waitsForCorrective)) ||
    (waitsForCorrective(step) && others.some((s) => s.corrective_actions))
  ) {
    reasons.push('corrective');
  }
  if (base.run.drop.some((rule) => rule.while_open?.includes(step.key))) reasons.push('drop_rule');
  return reasons;
}

/** Why the step cannot be taken off the route as the edits stand, or an empty list if it can. */
export function takeOffBlockers(
  base: RouteDefinition,
  edits: RouteEdits,
  id: string,
): ProtectedReason[] {
  const key = edits.steps.find((s) => s.id === id)?.key;
  const built = buildRoute(base, edits);
  const step = key === undefined ? undefined : stepOf(built, key);
  if (!step) return [];
  return blockers(
    base,
    step,
    built.steps.filter((s) => s.key !== key),
  );
}

export type RouteProblemCode =
  | 'stages_fixed'
  | 'stage_name_invalid'
  | 'stage_name_twice'
  | 'id_twice'
  | 'number_invalid'
  | 'number_taken'
  | 'number_fixed'
  | 'name_invalid'
  | 'stage_unknown'
  | 'no_doer'
  | 'role_unknown'
  | 'role_twice'
  | 'starts_after_itself'
  | 'starts_after_unknown'
  | 'starts_after_twice'
  | 'starts_after_nothing'
  | 'send_back_unknown'
  | 'send_back_no_decider'
  | 'send_back_first'
  | 'send_back_not_before'
  | 'loop'
  | 'stage_before_input'
  | 'all_sign_role'
  | 'checkpoint_no_signer'
  | 'baseline_no_signer'
  | 'needs_signer'
  | 'first_step_fixed'
  | 'protected'
  | 'not_valid';

export interface RouteProblem {
  code: RouteProblemCode;
  /** The step the problem is at. */
  step?: StepKey;
  /** The other step it is about: the one waited for, or sent back to. */
  other?: StepKey;
  /** The steps on a loop, in order. */
  steps?: StepKey[];
  stage?: number;
  role?: string;
  reason?: ProtectedReason;
  /** For `not_valid`: the route's own check, in its own words. */
  detail?: string;
}

export interface RouteRulesContext {
  /** The roles a step may name. The admin is not one of them. */
  roles: readonly string[];
  /** The roles whose every holder can sign any project: only these may be asked to all sign. */
  everyoneSigns: readonly string[];
}

/** A name a person reads, and the assistant is told: one line, not too long, no braces. */
const nameProblem = (name: string): boolean => {
  const trimmed = name.trim();
  return (
    trimmed.length === 0 ||
    trimmed !== name ||
    name.length > ROUTE_NAME_MAX ||
    /[\n\r{}]/.test(name)
  );
};

/**
 * What is wrong with the edits, or an empty list. Checked on the page at every change, so the
 * working copy is always a route that can run, and again by the backend. The two rules a person
 * can break by moving steps: the steps form a directed acyclic graph (`loop`), and a step is
 * never in a stage before a step it starts after (`stage_before_input`).
 */
export function routeProblems(
  base: RouteDefinition,
  edits: RouteEdits,
  ctx: RouteRulesContext,
): RouteProblem[] {
  const problems: RouteProblem[] = [];
  const live = new Map(base.steps.map((s) => [stepId(s), s]));
  const retired = new Map((base.retired_steps ?? []).map((s) => [stepId(s), s]));
  const roles = new Set(ctx.roles);
  const first = base.steps.find((s) => s.done_at_go);

  // The stages: the same ones, with names that tell them apart.
  const stageNos = base.stages.map((s) => s.no);
  if (
    edits.stages.length !== stageNos.length ||
    !stageNos.every((no) => edits.stages.some((s) => s.no === no))
  ) {
    problems.push({ code: 'stages_fixed' });
  }
  const stageNames = new Map<string, number>();
  for (const stage of edits.stages) {
    if (nameProblem(stage.name)) problems.push({ code: 'stage_name_invalid', stage: stage.no });
    const name = stage.name.trim().toLowerCase();
    const other = stageNames.get(name);
    // Said of both stages, so whichever of them is being renamed hears it.
    if (other !== undefined) {
      problems.push({ code: 'stage_name_twice', stage: stage.no });
      problems.push({ code: 'stage_name_twice', stage: other });
    }
    stageNames.set(name, stage.no);
  }

  // Which step is which: one entry for each, a number of its own, and its own number kept.
  const ids = new Set<string>();
  const keys = new Set<StepKey>();
  for (const step of edits.steps) {
    const known = live.get(step.id) ?? retired.get(step.id);
    if (ids.has(step.id)) problems.push({ code: 'id_twice', step: step.key });
    if (keys.has(step.key)) problems.push({ code: 'number_taken', step: step.key });
    else if (known && known.key !== step.key) {
      problems.push({ code: 'number_fixed', step: known.key });
    } else if (!known && !NEW_STEP_NUMBER.test(step.key)) {
      problems.push({ code: 'number_invalid', step: step.key });
    }
    ids.add(step.id);
    keys.add(step.key);
  }

  for (const step of edits.steps) {
    const at = { step: step.key };
    const prior = live.get(step.id) ?? retired.get(step.id);
    if (nameProblem(step.name)) problems.push({ code: 'name_invalid', ...at });
    if (!stageNos.includes(step.stage)) problems.push({ code: 'stage_unknown', ...at });

    if (step.doers.every((d) => d === TEAM)) problems.push({ code: 'no_doer', ...at });
    if (new Set(step.doers).size !== step.doers.length)
      problems.push({ code: 'role_twice', ...at });
    if (step.sendBack.some((r) => r.decidedBy === '')) {
      problems.push({ code: 'send_back_no_decider', ...at });
    }
    const named = [
      ...step.doers.filter((d) => d !== TEAM),
      ...(step.signer ? [step.signer] : []),
      ...step.sendBack.map((r) => r.decidedBy).filter((role) => role !== ''),
    ];
    for (const role of unique(named)) {
      if (!roles.has(role)) problems.push({ code: 'role_unknown', ...at, role });
    }

    if (step.startsAfter.includes(step.key)) problems.push({ code: 'starts_after_itself', ...at });
    if (new Set(step.startsAfter).size !== step.startsAfter.length) {
      problems.push({ code: 'starts_after_twice', ...at });
    }
    for (const other of unique(step.startsAfter)) {
      if (other !== step.key && !keys.has(other)) {
        problems.push({ code: 'starts_after_unknown', ...at, other });
      }
    }
    for (const other of unique(step.sendBack.flatMap((r) => r.to))) {
      if (!keys.has(other)) problems.push({ code: 'send_back_unknown', ...at, other });
      // The first step is done when the project is made: there is no work at it to do again.
      else if (first && other === first.key) {
        problems.push({ code: 'send_back_first', ...at, other });
      }
    }

    // A sign-off is what records a checkpoint's decision and makes the baseline.
    if (step.checkpoint && !step.signer) problems.push({ code: 'checkpoint_no_signer', ...at });
    if (prior?.baseline && !step.signer) problems.push({ code: 'baseline_no_signer', ...at });
    if (prior && prior.approve_requires.length > 0 && !step.signer) {
      problems.push({ code: 'needs_signer', ...at });
    }
    if (step.allMustSign && step.signer && !ctx.everyoneSigns.includes(step.signer)) {
      problems.push({ code: 'all_sign_role', ...at, role: step.signer });
    }
  }

  // The first step is the idea, done when the project is made: only its name is the page's to change.
  const firstEdit = first && edits.steps.find((s) => s.id === stepId(first));
  if (first && firstEdit) {
    const was = stepEditOf(first);
    const differs = (f: StepField) => JSON.stringify(firstEdit[f]) !== JSON.stringify(was[f]);
    if (STEP_FIELDS.some((f) => f !== 'name' && differs(f))) {
      problems.push({ code: 'first_step_fixed', step: first.key });
    }
  }
  if (problems.length > 0) return problems;

  const built = buildRoute(base, edits);
  // A step is off the route when the edits no longer have it: by its id, so another step that
  // was given its number does not stand in for it.
  for (const step of base.steps) {
    if (ids.has(stepId(step))) continue;
    for (const reason of blockers(base, step, built.steps)) {
      problems.push({ code: 'protected', step: step.key, reason });
    }
  }
  for (const step of built.steps) {
    if (!step.done_at_go && step.starts_when.length === 0) {
      problems.push({ code: 'starts_after_nothing', step: step.key });
    }
  }
  if (problems.length > 0) return problems;

  const inputs = inputsOf(built);
  const loop = findLoop(inputs);
  if (loop) return [{ code: 'loop', step: loop[0], steps: loop }];

  const stageOf = new Map(built.steps.map((s) => [s.key, s.stage]));
  for (const step of built.steps) {
    for (const other of inputs.get(step.key) ?? []) {
      if ((stageOf.get(other) as number) > step.stage) {
        problems.push({ code: 'stage_before_input', step: step.key, other });
      }
    }
    const earlier = stepsBefore(inputs, step.key);
    for (const other of unique(step.send_back.flatMap((r) => r.to))) {
      if (!earlier.has(other))
        problems.push({ code: 'send_back_not_before', step: step.key, other });
    }
  }
  if (problems.length > 0) return problems;

  // The route's own check is the last word: what it finds here, the codes above did not foresee.
  return validateRoute(built, { roles: [...ctx.roles] }).map((detail) => ({
    code: 'not_valid' as const,
    detail,
  }));
}

/** Where a step goes when it joins a stage: after the last step of that stage, or of an earlier one. */
const endOfStage = (steps: StepEdit[], stage: number): number =>
  steps.reduce((last, s, index) => (s.stage <= stage ? index : last), -1) + 1;

/**
 * The edits with a step added or replaced by `draft`, told by its id. A new step goes last in
 * its stage, and so does a step that was moved to another stage: the list reads stage by stage.
 */
export function withStep(edits: RouteEdits, draft: StepEdit): RouteEdits {
  const was = edits.steps.find((s) => s.id === draft.id);
  if (was && was.stage === draft.stage) {
    return { ...edits, steps: edits.steps.map((s) => (s.id === draft.id ? draft : s)) };
  }
  const others = edits.steps.filter((s) => s.id !== draft.id);
  const at = endOfStage(others, draft.stage);
  return { ...edits, steps: [...others.slice(0, at), draft, ...others.slice(at)] };
}

/**
 * The edits with a step given another number, and every step that started after it or sent work
 * back to it following. For a step that is not on the route yet: one that is keeps its number.
 */
export function renumber(edits: RouteEdits, id: string, key: StepKey): RouteEdits {
  const old = edits.steps.find((s) => s.id === id)?.key;
  if (old === undefined || old === key) return edits;
  const moved = (k: StepKey) => (k === old ? key : k);
  return {
    ...edits,
    steps: edits.steps.map((s) =>
      s.id === id
        ? { ...s, key }
        : {
            ...s,
            startsAfter: s.startsAfter.map(moved),
            sendBack: s.sendBack.map((r) => ({ ...r, to: r.to.map(moved) })),
          },
    ),
  };
}

/**
 * The steps `draft` may start after: those in its stage or an earlier one that do not themselves
 * come after it. So neither a loop nor a wait on a later stage can be picked.
 */
export function startsAfterChoices(
  base: RouteDefinition,
  edits: RouteEdits,
  draft: StepEdit,
): StepKey[] {
  const all = withStep(edits, { ...draft, startsAfter: [] });
  const later = stepsAfter(inputsOf(buildRoute(base, all)), draft.key);
  return all.steps
    .filter((s) => s.id !== draft.id && s.stage <= draft.stage && !later.has(s.key))
    .map((s) => s.key);
}

/**
 * The stages `draft` may be in: not before a step it starts after, and not after a step that
 * starts after it. `limits` names the steps that hold it there, so the page can say why.
 */
export function stageLimits(
  base: RouteDefinition,
  edits: RouteEdits,
  draft: StepEdit,
): { stages: number[]; notBefore: StepKey[]; notAfter: StepKey[] } {
  const built = buildRoute(base, withStep(edits, draft));
  const inputs = inputsOf(built);
  const stageOf = new Map(built.steps.map((s) => [s.key, s.stage]));
  const stage = (key: StepKey) => stageOf.get(key) as number;
  const before = inputs.get(draft.key) ?? [];
  const after = [...inputs].filter(([, waits]) => waits.includes(draft.key)).map(([k]) => k);
  const earliest = Math.max(0, ...before.map(stage));
  const latest = Math.min(Infinity, ...after.map(stage));
  return {
    stages: base.stages.map((s) => s.no).filter((no) => no >= earliest && no <= latest),
    notBefore: before.filter((k) => stage(k) === earliest),
    notAfter: after.filter((k) => stage(k) === latest),
  };
}

export const stageChoices = (base: RouteDefinition, edits: RouteEdits, draft: StepEdit): number[] =>
  stageLimits(base, edits, draft).stages;

/** The steps `draft` may send work back to: the steps that come before it, but for the first. */
export function sendBackChoices(
  base: RouteDefinition,
  edits: RouteEdits,
  draft: StepEdit,
): StepKey[] {
  const all = withStep(edits, draft);
  const built = buildRoute(base, all);
  const earlier = stepsBefore(inputsOf(built), draft.key);
  const first = built.steps.find((s) => s.done_at_go)?.key;
  return all.steps.filter((s) => earlier.has(s.key) && s.key !== first).map((s) => s.key);
}

/** What taking a step off does to a step that started after it or sent work back to it. */
function withoutStep(
  step: Pick<StepEdit, 'key' | 'startsAfter' | 'sendBack'>,
  key: StepKey,
  waitedFor: StepKey[],
): Pick<StepEdit, 'startsAfter' | 'sendBack'> {
  return {
    startsAfter: step.startsAfter.includes(key)
      ? unique(step.startsAfter.flatMap((k) => (k === key ? waitedFor : [k]))).filter(
          (k) => k !== step.key,
        )
      : step.startsAfter,
    sendBack: step.sendBack
      .map((r) => ({ ...r, to: r.to.filter((k) => k !== key) }))
      .filter((r) => r.to.length > 0),
  };
}

/**
 * The edits with a step taken off the route. The steps that started after it now start after
 * what it waited for, so the route stays joined up, and no step sends work back to it.
 */
export function takeOff(base: RouteDefinition, edits: RouteEdits, id: string): RouteEdits {
  const key = edits.steps.find((s) => s.id === id)?.key;
  const built = buildRoute(base, edits);
  const step = key === undefined ? undefined : stepOf(built, key);
  if (key === undefined || !step) return edits;
  const waitedFor = directInputs(built, step);
  return {
    ...edits,
    steps: edits.steps
      .filter((s) => s.id !== id)
      .map((s) => ({ ...s, ...withoutStep(s, key, waitedFor) })),
  };
}

/** The steps taken off the route, as the edits stand: those to list under "Taken off the route". */
export function takenOff(base: RouteDefinition, edits: RouteEdits): StepDefinition[] {
  return buildRoute(base, edits).retired_steps ?? [];
}

/**
 * The edits with a taken-off step put back, as it was.
 *
 * A step taken off in these same edits comes back as an undo: where it was in the list, and with
 * the steps that started after it, or sent work back to it, doing so again, wherever they still
 * have exactly what taking it off gave them. A step taken off before comes back last in its
 * stage, without what is no longer there to start after or send work back to.
 *
 * What comes back is checked like any change (`routeProblems`): its number may be another step's
 * by now, or what it started after may have moved.
 */
export function putBack(base: RouteDefinition, edits: RouteEdits, id: string): RouteEdits | null {
  const step = takenOff(base, edits).find((s) => stepId(s) === id);
  if (!step) return null;
  const numbers = new Map(edits.steps.map((s) => [s.key, s.stage]));
  const here = (k: StepKey) => numbers.has(k);
  const was = stepEditOf(step);
  const back: StepEdit = {
    ...was,
    startsAfter: was.startsAfter.filter((k) => here(k) && (numbers.get(k) as number) <= was.stage),
    sendBack: was.sendBack
      .map((r) => ({ ...r, to: r.to.filter(here) }))
      .filter((r) => r.to.length > 0),
  };
  const before = base.steps.findIndex((s) => stepId(s) === id);
  // Taken off before these edits: it joins its stage like a new step.
  if (before < 0) return withStep(edits, back);

  // Taken off in these edits. What taking it off did to another step is undone where that step
  // has not been changed since.
  const waitedFor = directInputs(base, step);
  const original = new Map(base.steps.map((s) => [stepId(s), stepEditOf(s)]));
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const steps = edits.steps.map((s) => {
    const first = original.get(s.id);
    if (!first) return s;
    const after = withoutStep(first, step.key, waitedFor);
    // Both or neither: a step can send work back only to a step it still comes after.
    if (!same(s.startsAfter, after.startsAfter) || !same(s.sendBack, after.sendBack)) return s;
    return {
      ...s,
      startsAfter: first.startsAfter.filter((k) => k === step.key || here(k)),
      sendBack: first.sendBack
        .map((r) => ({ ...r, to: r.to.filter((k) => k === step.key || here(k)) }))
        .filter((r) => r.to.length > 0),
    };
  });
  // Back where it was: after the nearest step before it that is still in its stage.
  const present = new Set(steps.map((s) => s.id));
  const neighbour = base.steps
    .slice(0, before)
    .reverse()
    .find((s) => present.has(stepId(s)) && s.stage === was.stage);
  const at = neighbour
    ? steps.findIndex((s) => s.id === stepId(neighbour)) + 1
    : Math.max(
        0,
        steps.findIndex((s) => s.stage >= was.stage),
      );
  const index = steps.some((s) => s.stage >= was.stage) || neighbour ? at : steps.length;
  return { ...edits, steps: [...steps.slice(0, index), back, ...steps.slice(index)] };
}

export type RouteChange =
  | { type: 'step_added'; step: StepKey; name: string }
  | { type: 'step_put_back'; step: StepKey; name: string }
  | { type: 'step_taken_off'; step: StepKey; name: string }
  | { type: 'step_changed'; step: StepKey; name: string; fields: StepField[] }
  | { type: 'stage_renamed'; stage: number; from: string; to: string }
  | { type: 'order_changed' };

/**
 * What the edits change, one entry per step or stage: for the page's count, its question and the
 * record. Steps are told apart by id, so a step taken off and another given its number are two
 * entries, each with the number they share.
 */
export function routeChanges(base: RouteDefinition, edits: RouteEdits): RouteChange[] {
  const changes: RouteChange[] = [];
  const was = editsOf(base);
  const old = new Map(was.steps.map((s) => [s.id, s]));
  const retired = new Set((base.retired_steps ?? []).map(stepId));
  const now = new Set(edits.steps.map((s) => s.id));

  for (const stage of edits.stages) {
    const from = was.stages.find((s) => s.no === stage.no)?.name;
    if (from !== undefined && from !== stage.name) {
      changes.push({ type: 'stage_renamed', stage: stage.no, from, to: stage.name });
    }
  }
  for (const step of edits.steps) {
    const prior = old.get(step.id);
    if (!prior) {
      changes.push({
        type: retired.has(step.id) ? 'step_put_back' : 'step_added',
        step: step.key,
        name: step.name,
      });
      continue;
    }
    const fields = STEP_FIELDS.filter((f) => JSON.stringify(prior[f]) !== JSON.stringify(step[f]));
    if (fields.length > 0) {
      changes.push({ type: 'step_changed', step: step.key, name: step.name, fields });
    }
  }
  for (const step of was.steps) {
    if (!now.has(step.id))
      changes.push({ type: 'step_taken_off', step: step.key, name: step.name });
  }
  // The same steps listed another way round, within a stage.
  const movedStage = new Set(
    edits.steps.filter((s) => old.has(s.id) && old.get(s.id)?.stage !== s.stage).map((s) => s.id),
  );
  const listed = (steps: StepEdit[]) =>
    steps
      .filter((s) => old.has(s.id) && now.has(s.id) && !movedStage.has(s.id))
      .sort((a, b) => a.stage - b.stage)
      .map((s) => s.id);
  if (!sameList(listed(was.steps), listed(edits.steps))) changes.push({ type: 'order_changed' });
  return changes;
}

/**
 * Which change, if any, each step of the edits is part of: for the mark beside a step on the
 * page. By id, since a number may be shared by a step taken off and one just added.
 */
export function stepMarks(
  base: RouteDefinition,
  edits: RouteEdits,
): Map<string, 'added' | 'put_back' | 'changed'> {
  const old = new Map(editsOf(base).steps.map((s) => [s.id, s]));
  const retired = new Set((base.retired_steps ?? []).map(stepId));
  const marks = new Map<string, 'added' | 'put_back' | 'changed'>();
  for (const step of edits.steps) {
    const prior = old.get(step.id);
    if (!prior) marks.set(step.id, retired.has(step.id) ? 'put_back' : 'added');
    else if (STEP_FIELDS.some((f) => JSON.stringify(prior[f]) !== JSON.stringify(step[f]))) {
      marks.set(step.id, 'changed');
    }
  }
  return marks;
}

/** What a step carries that the route page shows and cannot change. */
export type SpecialRule =
  | { kind: 'first' }
  | { kind: 'launch' }
  | { kind: 'baseline' }
  /** A prerequisite it waits for before it opens. */
  | { kind: 'waits_for'; name: string }
  /** A prerequisite it waits for before it can be handed in or signed. */
  | { kind: 'hands_in_after'; name: string }
  | { kind: 'records'; name: string }
  | { kind: 'question'; name: string }
  | { kind: 'path'; names: string[] }
  | { kind: 'corrective_raised' }
  | { kind: 'corrective_closed' }
  | { kind: 'extra_task'; name: string }
  | { kind: 'outside'; names: string[] };

/** The special rules of a step, live or taken off, in plain parts for the page to word. */
export function specialRules(route: RouteDefinition, key: StepKey): SpecialRule[] {
  const step = stepOf(route, key) ?? (route.retired_steps ?? []).find((s) => s.key === key) ?? null;
  if (!step) return [];
  const rules: SpecialRule[] = [];
  if (step.done_at_go) rules.push({ kind: 'first' });
  if (stepConditionKey(route.run.completed_when) === key) rules.push({ kind: 'launch' });
  if (step.baseline) rules.push({ kind: 'baseline' });
  const prerequisite = (c: Condition) =>
    'milestone_reached' in c
      ? route.milestones.find((m) => m.key === c.milestone_reached)?.name
      : undefined;
  const prerequisites = (conditions: Condition[]) =>
    unique(conditions.flatMap((c) => prerequisite(c) ?? []));
  for (const name of prerequisites(step.starts_when)) rules.push({ kind: 'waits_for', name });
  for (const name of prerequisites([...step.submit_requires, ...step.approve_requires])) {
    rules.push({ kind: 'hands_in_after', name });
  }
  for (const m of route.milestones) {
    if (m.recorded_at === key) rules.push({ kind: 'records', name: m.name });
  }
  for (const d of step.decisions) rules.push({ kind: 'question', name: d.name });
  if (step.path) rules.push({ kind: 'path', names: step.path.options.map((o) => o.name) });
  if (step.corrective_actions) rules.push({ kind: 'corrective_raised' });
  if (waitsForCorrective(step)) rules.push({ kind: 'corrective_closed' });
  for (const t of step.tasks) rules.push({ kind: 'extra_task', name: t.name });
  if (step.outside.length > 0) rules.push({ kind: 'outside', names: [...step.outside] });
  return rules;
}
