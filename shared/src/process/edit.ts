import { z } from 'zod';
import {
  StepKey,
  TEAM,
  directInputs,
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
 */

/** What may be changed about a step on the route page. */
export const StepEdit = z.strictObject({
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
 * The route with the edits made. A step keeps everything the page cannot change (its questions,
 * its path, the prerequisites it waits for, what its sign-off needs). "Starts after" is written
 * as the earlier step being approved, or done where it has no sign-off, by the signers as they
 * are after the edits. A step left out of the edits is taken off the route and kept in
 * `retired_steps`; one of those named in the edits is put back.
 */
export function buildRoute(
  base: RouteDefinition,
  edits: RouteEdits,
  options: { version?: number } = {},
): RouteDefinition {
  const live = new Map(base.steps.map((s) => [s.key, s]));
  const retired = new Map((base.retired_steps ?? []).map((s) => [s.key, s]));
  const signerOf = new Map(edits.steps.map((s) => [s.key, s.signer]));
  const finished = (key: StepKey): Condition =>
    signerOf.get(key) ? { step_approved: key } : { step_done: key };
  const settle = (c: Condition): Condition => {
    const key = stepConditionKey(c);
    return key === null ? c : finished(key);
  };

  const build = (edit: StepEdit): StepDefinition => {
    const prior = live.get(edit.key) ?? retired.get(edit.key) ?? blankStep(edit.key);
    const startedAfter = prior.starts_when.flatMap((c) => stepConditionKey(c) ?? []);
    const carried = prior.starts_when.filter((c) => stepConditionKey(c) === null);
    return {
      ...prior,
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

  const kept = new Set(edits.steps.map((s) => s.key));
  const names = new Map(edits.stages.map((s) => [s.no, s.name]));
  const takenOff = [
    ...(base.retired_steps ?? []).filter((s) => !kept.has(s.key)),
    ...base.steps.filter((s) => !kept.has(s.key)),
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
  key: StepKey,
): ProtectedReason[] {
  const built = buildRoute(base, edits);
  const step = stepOf(built, key);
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
  | 'number_invalid'
  | 'number_taken'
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
  const live = new Map(base.steps.map((s) => [s.key, s]));
  const retired = new Map((base.retired_steps ?? []).map((s) => [s.key, s]));
  const roles = new Set(ctx.roles);

  // The stages: the same ones, with names that tell them apart.
  const stageNos = base.stages.map((s) => s.no);
  if (
    edits.stages.length !== stageNos.length ||
    !stageNos.every((no) => edits.stages.some((s) => s.no === no))
  ) {
    problems.push({ code: 'stages_fixed' });
  }
  const stageNames = new Set<string>();
  for (const stage of edits.stages) {
    if (nameProblem(stage.name)) problems.push({ code: 'stage_name_invalid', stage: stage.no });
    const name = stage.name.trim().toLowerCase();
    if (stageNames.has(name)) problems.push({ code: 'stage_name_twice', stage: stage.no });
    stageNames.add(name);
  }

  const keys = new Set<StepKey>();
  for (const step of edits.steps) {
    if (keys.has(step.key)) problems.push({ code: 'number_taken', step: step.key });
    else if (!live.has(step.key) && !retired.has(step.key) && !NEW_STEP_NUMBER.test(step.key)) {
      problems.push({ code: 'number_invalid', step: step.key });
    }
    keys.add(step.key);
  }

  for (const step of edits.steps) {
    const at = { step: step.key };
    const prior = live.get(step.key) ?? retired.get(step.key);
    if (nameProblem(step.name)) problems.push({ code: 'name_invalid', ...at });
    if (!stageNos.includes(step.stage)) problems.push({ code: 'stage_unknown', ...at });

    if (step.doers.every((d) => d === TEAM)) problems.push({ code: 'no_doer', ...at });
    if (new Set(step.doers).size !== step.doers.length)
      problems.push({ code: 'role_twice', ...at });
    const named = [
      ...step.doers.filter((d) => d !== TEAM),
      ...(step.signer ? [step.signer] : []),
      ...step.sendBack.map((r) => r.decidedBy),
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
      else if (live.get(other)?.done_at_go) {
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
  const first = base.steps.find((s) => s.done_at_go);
  const firstEdit = first && edits.steps.find((s) => s.key === first.key);
  if (first && firstEdit) {
    const was = stepEditOf(first);
    const differs = (f: StepField) => JSON.stringify(firstEdit[f]) !== JSON.stringify(was[f]);
    if (STEP_FIELDS.some((f) => f !== 'name' && differs(f))) {
      problems.push({ code: 'first_step_fixed', step: first.key });
    }
  }
  if (problems.length > 0) return problems;

  const built = buildRoute(base, edits);
  for (const step of base.steps) {
    if (keys.has(step.key)) continue;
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

/** The edits with a step added or replaced by `draft`. A new step goes last in its stage. */
export function withStep(edits: RouteEdits, draft: StepEdit): RouteEdits {
  const at = edits.steps.findIndex((s) => s.key === draft.key);
  if (at >= 0) {
    return { ...edits, steps: edits.steps.map((s, i) => (i === at ? draft : s)) };
  }
  const lastOfStage = edits.steps.reduce((last, s, i) => (s.stage <= draft.stage ? i : last), -1);
  return {
    ...edits,
    steps: [...edits.steps.slice(0, lastOfStage + 1), draft, ...edits.steps.slice(lastOfStage + 1)],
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
    .filter((s) => s.key !== draft.key && s.stage <= draft.stage && !later.has(s.key))
    .map((s) => s.key);
}

/**
 * The stages `draft` may be in: not before a step it starts after, and not after a step that
 * starts after it.
 */
export function stageChoices(base: RouteDefinition, edits: RouteEdits, draft: StepEdit): number[] {
  const built = buildRoute(base, withStep(edits, draft));
  const inputs = inputsOf(built);
  const stageOf = new Map(built.steps.map((s) => [s.key, s.stage]));
  const stages = (keys: StepKey[]) => keys.map((k) => stageOf.get(k) as number);
  const earliest = Math.max(0, ...stages(inputs.get(draft.key) ?? []));
  const latest = Math.min(
    Infinity,
    ...stages([...inputs].filter(([, waits]) => waits.includes(draft.key)).map(([k]) => k)),
  );
  return base.stages.map((s) => s.no).filter((no) => no >= earliest && no <= latest);
}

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

/**
 * The edits with a step taken off the route. The steps that started after it now start after
 * what it waited for, so the route stays joined up, and no step sends work back to it.
 */
export function takeOff(base: RouteDefinition, edits: RouteEdits, key: StepKey): RouteEdits {
  const built = buildRoute(base, edits);
  const step = stepOf(built, key);
  if (!step) return edits;
  const waitedFor = directInputs(built, step);
  return {
    ...edits,
    steps: edits.steps
      .filter((s) => s.key !== key)
      .map((s) => ({
        ...s,
        startsAfter: s.startsAfter.includes(key)
          ? unique(s.startsAfter.flatMap((k) => (k === key ? waitedFor : [k]))).filter(
              (k) => k !== s.key,
            )
          : s.startsAfter,
        sendBack: s.sendBack
          .map((r) => ({ ...r, to: r.to.filter((k) => k !== key) }))
          .filter((r) => r.to.length > 0),
      })),
  };
}

/** The steps taken off the route, as the edits stand: those to list under "Taken off the route". */
export function takenOff(base: RouteDefinition, edits: RouteEdits): StepDefinition[] {
  return buildRoute(base, edits).retired_steps ?? [];
}

/**
 * A taken-off step as it would come back: as it was, without what is no longer there to start
 * after or send back to. The page opens it in the Change box, so it is checked before it is back.
 */
export function putBackEdit(
  base: RouteDefinition,
  edits: RouteEdits,
  key: StepKey,
): StepEdit | null {
  const step = takenOff(base, edits).find((s) => s.key === key);
  if (!step) return null;
  const was = stepEditOf(step);
  const stageOf = new Map(edits.steps.map((s) => [s.key, s.stage]));
  const here = (k: StepKey) => stageOf.has(k);
  return {
    ...was,
    startsAfter: was.startsAfter.filter((k) => here(k) && (stageOf.get(k) as number) <= was.stage),
    sendBack: was.sendBack
      .map((r) => ({ ...r, to: r.to.filter(here) }))
      .filter((r) => r.to.length > 0),
  };
}

export type RouteChange =
  | { type: 'step_added'; step: StepKey; name: string }
  | { type: 'step_put_back'; step: StepKey; name: string }
  | { type: 'step_taken_off'; step: StepKey; name: string }
  | { type: 'step_changed'; step: StepKey; name: string; fields: StepField[] }
  | { type: 'stage_renamed'; stage: number; from: string; to: string }
  | { type: 'order_changed' };

/** What the edits change, one entry per step or stage: for the page's count, its question and the record. */
export function routeChanges(base: RouteDefinition, edits: RouteEdits): RouteChange[] {
  const changes: RouteChange[] = [];
  const was = editsOf(base);
  const old = new Map(was.steps.map((s) => [s.key, s]));
  const retired = new Set((base.retired_steps ?? []).map((s) => s.key));
  const now = new Set(edits.steps.map((s) => s.key));

  for (const stage of edits.stages) {
    const from = was.stages.find((s) => s.no === stage.no)?.name;
    if (from !== undefined && from !== stage.name) {
      changes.push({ type: 'stage_renamed', stage: stage.no, from, to: stage.name });
    }
  }
  for (const step of edits.steps) {
    const prior = old.get(step.key);
    if (!prior) {
      changes.push({
        type: retired.has(step.key) ? 'step_put_back' : 'step_added',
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
    if (!now.has(step.key))
      changes.push({ type: 'step_taken_off', step: step.key, name: step.name });
  }
  // The same steps listed another way round, within a stage.
  const order = (steps: StepEdit[]) =>
    steps
      .filter((s) => old.has(s.key) && now.has(s.key))
      .sort((a, b) => a.stage - b.stage)
      .map((s) => s.key);
  const moved = new Set(
    changes.flatMap((c) =>
      c.type === 'step_changed' && c.fields.includes('stage') ? [c.step] : [],
    ),
  );
  const listed = (steps: StepEdit[]) => order(steps).filter((k) => !moved.has(k));
  if (!sameList(listed(was.steps), listed(edits.steps))) changes.push({ type: 'order_changed' });
  return changes;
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
