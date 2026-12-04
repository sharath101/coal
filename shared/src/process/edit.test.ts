import { describe, expect, it } from 'vitest';
import { RouteDefinition, directInputs, validateRoute } from './definition';
import {
  buildRoute,
  editsOf,
  putBackEdit,
  routeChanges,
  routeProblems,
  sendBackChoices,
  specialRules,
  stageChoices,
  startsAfterChoices,
  takeOff,
  takeOffBlockers,
  takenOff,
  withStep,
  type RouteEdits,
  type StepEdit,
} from './edit';
import { loadRoute } from './files';

const route = loadRoute('rnd-route', 4);
const ROLES = [
  'board',
  'vp',
  'rd_head',
  'rd_lead',
  'design_engineer',
  'aems',
  'pme',
  'rd_ops',
  'dard',
  'qc_inspector',
];
const ctx = { roles: ROLES, everyoneSigns: ['board', 'vp', 'rd_head'] };

const edits = () => editsOf(route);
const step = (e: RouteEdits, key: string) => e.steps.find((s) => s.key === key) as StepEdit;
const change = (e: RouteEdits, key: string, patch: Partial<StepEdit>): RouteEdits => ({
  ...e,
  steps: e.steps.map((s) => (s.key === key ? { ...s, ...patch } : s)),
});
const problems = (e: RouteEdits, base = route) => routeProblems(base, e, ctx);
const codes = (e: RouteEdits, base = route) => problems(e, base).map((p) => p.code);

/** A made-up step, added between 17 and 18. */
const riskReview: StepEdit = {
  key: '17a',
  name: 'Risk review',
  stage: 4,
  doers: ['rd_lead'],
  signer: 'rd_head',
  allMustSign: false,
  checkpoint: false,
  days: 3,
  startsAfter: ['17'],
  sendBack: [],
};

describe('the part of a route the page may change', () => {
  it('builds the same route when nothing is changed, for every route file', () => {
    for (const version of [2, 3, 4]) {
      const r = loadRoute('rnd-route', version);
      expect(buildRoute(r, editsOf(r))).toEqual(r);
      expect(routeProblems(r, editsOf(r), ctx)).toEqual([]);
    }
  });

  it('carries what the page cannot change: questions, paths, prerequisites, what a sign-off needs', () => {
    const built = buildRoute(route, change(edits(), '12', { signer: 'vp', days: 4 }), {
      version: 5,
    });
    const was = route.steps.find((s) => s.key === '12')!;
    const now = built.steps.find((s) => s.key === '12')!;
    expect(built.version).toBe(5);
    expect(now).toEqual({ ...was, signer: 'vp', default_days: 4 });
    expect(built.milestones).toEqual(route.milestones);
    expect(built.messages).toEqual(route.messages);
    expect(built.run).toEqual(route.run);
    // What is built is a whole route: nothing the schema would add or refuse.
    expect(RouteDefinition.parse(built)).toEqual(built);
  });

  it('keeps the prerequisites a step waits for when what it starts after changes', () => {
    const built = buildRoute(route, change(edits(), '10', { startsAfter: ['7', '9'] }));
    expect(built.steps.find((s) => s.key === '10')!.starts_when).toEqual([
      { step_approved: '7' },
      { step_approved: '9' },
      { milestone_reached: 'material_received_implant' },
      { milestone_reached: 'test_licence_recorded' },
    ]);
    expect(validateRoute(built)).toEqual([]);
  });

  it('writes "starts after" by whether the earlier step has a sign-off', () => {
    const e = change(edits(), '2a', { signer: null });
    expect(codes(e)).toEqual([]);
    const built = buildRoute(route, e);
    expect(built.steps.find((s) => s.key === '22')!.starts_when).toEqual([
      { step_approved: '21' },
      { step_done: '2a' },
    ]);
    // The launch step too: the run ends when it is done, signed or not.
    const launch = buildRoute(route, change(edits(), '25', { signer: null }));
    expect(launch.run.completed_when).toEqual({ step_done: '25' });
    expect(codes(change(edits(), '25', { signer: null }))).toEqual([]);
  });

  it('adds a step last in its stage, and joins it in', () => {
    let e = withStep(edits(), riskReview);
    expect(e.steps.map((s) => s.key).slice(-11, -8)).toEqual(['17', '18', '17a']);
    e = change(e, '18', { startsAfter: ['17a'] });
    expect(problems(e)).toEqual([]);
    const built = buildRoute(route, e, { version: 5 });
    expect(built.steps).toHaveLength(29);
    expect(
      directInputs(
        built,
        built.steps.find((s) => s.key === '18')!,
      ),
    ).toEqual(['17a']);
    expect(built.steps.find((s) => s.key === '17a')).toMatchObject({
      name: 'Risk review',
      starts_when: [{ step_approved: '17' }],
      decisions: [],
      done_at_go: false,
    });
  });
});

describe('the rules checked at every change', () => {
  it('refuses a loop: the steps form a directed acyclic graph', () => {
    // Straight back: 10 starts after 7, so 7 cannot start after 10.
    expect(problems(change(edits(), '7', { startsAfter: ['5', '10'] }))).toEqual([
      { code: 'loop', step: '7', steps: ['7', '10'] },
    ]);
    // Through other steps: 5 → 7 → 10 → 12 → 13, so 5 cannot start after 13.
    const far = problems(change(edits(), '5', { startsAfter: ['13'] }));
    expect(far).toHaveLength(1);
    expect(far[0]).toMatchObject({ code: 'loop' });
    expect(far[0]!.steps).toEqual(expect.arrayContaining(['5', '13']));
    // A prerequisite counts: 21 waits for what is recorded at 20, so 20 cannot start after 21.
    expect(codes(change(edits(), '20', { startsAfter: ['19', '21'] }))).toEqual(['loop']);
  });

  it('refuses a step in a stage before a step it starts after, whichever of the two moved', () => {
    expect(problems(change(edits(), '12', { stage: 2 }))).toEqual([
      { code: 'stage_before_input', step: '12', other: '10' },
      { code: 'stage_before_input', step: '12', other: '11' },
    ]);
    expect(problems(change(edits(), '7', { stage: 4 }))).toEqual([
      { code: 'stage_before_input', step: '10', other: '7' },
    ]);
    // The same stage, or a later one, is fine.
    expect(codes(change(edits(), '9', { stage: 3 }))).toEqual([]);
    // The route's own check says the same of a route however it was made.
    const built = buildRoute(route, change(edits(), '12', { stage: 2 }));
    expect(validateRoute(built).join()).toContain('Step 12 is in stage 2, before step 10');
  });

  it('offers only what the rules allow', () => {
    const e = edits();
    expect(startsAfterChoices(route, e, step(e, '7'))).toEqual([
      'C',
      '1',
      '2',
      '2a',
      '3',
      '4',
      '5',
      '6',
      '8',
      '9',
    ]);
    expect(stageChoices(route, e, step(e, '12'))).toEqual([3, 4]);
    expect(stageChoices(route, e, step(e, 'C'))).toEqual([1]);
    // Work is never sent back to the first step: it is done when the project is made.
    expect(sendBackChoices(route, e, step(e, '10'))).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    // Nothing offered can make a loop or reach into a later stage.
    for (const s of e.steps.filter((x) => x.key !== 'C')) {
      for (const other of startsAfterChoices(route, e, s)) {
        const found = codes(change(e, s.key, { startsAfter: [other] }));
        expect(found).not.toContain('loop');
        expect(found).not.toContain('stage_before_input');
      }
      for (const stage of stageChoices(route, e, s)) {
        expect(codes(change(e, s.key, { stage }))).toEqual([]);
      }
    }
  });

  it('refuses a step that starts after nothing, but not one that waits for a prerequisite', () => {
    expect(problems(change(edits(), '13', { startsAfter: [] }))).toEqual([
      { code: 'starts_after_nothing', step: '13' },
    ]);
    // Step 21 starts after no step: it waits for the trial surgeries, recorded at step 20.
    expect(step(edits(), '21').startsAfter).toEqual([]);
    expect(codes(change(edits(), '13', { startsAfter: ['13'] }))).toEqual(['starts_after_itself']);
    expect(problems(change(edits(), '13', { startsAfter: ['99'] }))).toEqual([
      { code: 'starts_after_unknown', step: '13', other: '99' },
    ]);
    expect(codes(change(edits(), '13', { startsAfter: ['12', '12'] }))).toEqual([
      'starts_after_twice',
    ]);
  });

  it('refuses a number that is not one, is taken, or would read as the first step', () => {
    const add = (key: string) => withStep(edits(), { ...riskReview, key });
    expect(codes(add('17a'))).toEqual([]);
    expect(problems(add('0'))).toEqual([{ code: 'number_invalid', step: '0' }]);
    expect(codes(add('A1'))).toEqual(['number_invalid']);
    expect(codes(add('1000'))).toEqual(['number_invalid']);
    const twice = edits();
    twice.steps.push({ ...riskReview, key: '17' });
    expect(codes(twice)).toContain('number_taken');
  });

  it('refuses a name that is empty, too long, on two lines or with braces', () => {
    for (const name of ['', ' Risk', 'x'.repeat(81), 'Risk\nreview', 'Risk {project}']) {
      expect(problems(change(edits(), '17', { name }))).toEqual([
        { code: 'name_invalid', step: '17' },
      ]);
    }
    expect(codes(change(edits(), '17', { name: 'x'.repeat(80) }))).toEqual([]);
  });

  it('lets a stage be renamed, and nothing else about the stages', () => {
    const renamed = (name: string): RouteEdits => ({
      ...edits(),
      stages: edits().stages.map((s) => (s.no === 2 ? { ...s, name } : s)),
    });
    expect(problems(renamed('Plan and design'))).toEqual([]);
    expect(buildRoute(route, renamed('Plan and design')).stages[1]).toEqual({
      no: 2,
      name: 'Plan and design',
    });
    expect(problems(renamed(''))).toEqual([{ code: 'stage_name_invalid', stage: 2 }]);
    expect(problems(renamed('idea and go-ahead'))).toEqual([
      { code: 'stage_name_twice', stage: 2 },
    ]);
    expect(codes({ ...edits(), stages: edits().stages.slice(0, 5) })).toEqual(['stages_fixed']);
    expect(codes({ ...edits(), stages: [...edits().stages, { no: 7, name: 'After' }] })).toEqual([
      'stages_fixed',
    ]);
    expect(codes(change(edits(), '9', { stage: 7 }))).toEqual(['stage_unknown']);
  });

  it('refuses a step nobody does, and a role there is not', () => {
    expect(codes(change(edits(), '7', { doers: [] }))).toEqual(['no_doer']);
    expect(codes(change(edits(), '7', { doers: ['team'] }))).toEqual(['no_doer']);
    expect(codes(change(edits(), '7', { doers: ['team', 'rd_lead'] }))).toEqual([]);
    expect(codes(change(edits(), '7', { doers: ['pme', 'pme'] }))).toEqual(['role_twice']);
    expect(problems(change(edits(), '7', { doers: ['wizard'] }))).toEqual([
      { code: 'role_unknown', step: '7', role: 'wizard' },
    ]);
    // The admin sets the route up and works on no step.
    expect(codes(change(edits(), '7', { signer: 'admin' }))).toEqual(['role_unknown']);
    expect(codes(change(edits(), '7', { signer: 'team' }))).toEqual(['role_unknown']);
  });

  it('asks everyone to sign only where everyone can', () => {
    expect(problems(change(edits(), '7', { allMustSign: true }))).toEqual([
      { code: 'all_sign_role', step: '7', role: 'rd_lead' },
    ]);
    expect(codes(change(edits(), '3', { allMustSign: true }))).toEqual([]);
    // Without a signer there is nobody to ask.
    const built = buildRoute(route, change(edits(), '4', { signer: null, checkpoint: false }));
    expect(built.steps.find((s) => s.key === '4')!.all_must_sign).toBe(false);
  });

  it('keeps the sign-off where a special rule needs it', () => {
    expect(codes(change(edits(), '12', { signer: null }))).toEqual([
      'checkpoint_no_signer',
      'needs_signer',
    ]);
    expect(codes(change(edits(), '5', { signer: null }))).toEqual(['baseline_no_signer']);
    expect(codes(change(edits(), '7', { checkpoint: true }))).toEqual([]);
    expect(codes(change(edits(), '24a', { checkpoint: true }))).toEqual(['checkpoint_no_signer']);
  });

  it('lets only the name of the first step change', () => {
    expect(codes(change(edits(), 'C', { name: 'The first idea' }))).toEqual([]);
    for (const patch of [{ doers: ['rd_head'] }, { signer: 'vp' }, { days: 2 }, { stage: 2 }]) {
      expect(codes(change(edits(), 'C', patch))).toContain('first_step_fixed');
    }
    // Whatever order the page sends the fields in.
    const c = step(edits(), 'C');
    const shuffled = Object.fromEntries(Object.entries(c).reverse()) as StepEdit;
    expect(codes(change(edits(), 'C', shuffled))).toEqual([]);
  });

  it('sends work back only to a step that comes before, checked on every step', () => {
    const wrong = change(edits(), '10', { sendBack: [{ to: ['8'], decidedBy: 'rd_head' }] });
    expect(problems(wrong)).toEqual([{ code: 'send_back_not_before', step: '10', other: '8' }]);
    expect(
      problems(change(edits(), '10', { sendBack: [{ to: ['99'], decidedBy: 'rd_head' }] })),
    ).toEqual([{ code: 'send_back_unknown', step: '10', other: '99' }]);
    expect(
      problems(change(edits(), '10', { sendBack: [{ to: ['C'], decidedBy: 'rd_head' }] })),
    ).toEqual([{ code: 'send_back_first', step: '10', other: 'C' }]);
    // Rewiring one step can strand another's send-back: 12, 13 and 18 send work back to 7.
    const rewired = change(edits(), '10', { startsAfter: ['8'], sendBack: [] });
    expect(problems(rewired)).toEqual([
      { code: 'send_back_not_before', step: '12', other: '7' },
      { code: 'send_back_not_before', step: '13', other: '7' },
      { code: 'send_back_not_before', step: '18', other: '7' },
    ]);
  });
});

describe('taking a step off the route, and putting it back', () => {
  it('joins the route up around the step, and keeps the step', () => {
    const e = takeOff(route, edits(), '17');
    expect(step(e, '18').startsAfter).toEqual(['16']);
    expect(step(e, '18').sendBack[0]!.to).not.toContain('17');
    expect(problems(e)).toEqual([]);
    const built = buildRoute(route, e, { version: 5 });
    expect(built.steps).toHaveLength(27);
    expect(built.retired_steps).toEqual([route.steps.find((s) => s.key === '17')]);
    expect(takenOff(route, e).map((s) => s.key)).toEqual(['17']);
    expect(validateRoute(built)).toEqual([]);
  });

  it('joins up through a prerequisite: without 21, step 22 starts after the trials', () => {
    const e = takeOff(route, edits(), '21');
    expect(step(e, '22').startsAfter).toEqual(['20', '2a']);
    expect(problems(e)).toEqual([]);
  });

  it('says why a step cannot be taken off', () => {
    const why = (key: string) => takeOffBlockers(route, edits(), key);
    expect(why('C')).toEqual(['first']);
    expect(why('25')).toEqual(['launch']);
    expect(why('5')).toEqual(['baseline']);
    expect(why('6')).toEqual(['prerequisite']);
    expect(why('20')).toEqual(['prerequisite']);
    expect(why('12')).toEqual(['answer_used']);
    expect(why('16')).toEqual(['corrective']);
    expect(why('18')).toEqual(['corrective']);
    expect(why('4')).toEqual(['drop_rule']);
    expect(why('23')).toEqual(['drop_rule']);
    for (const key of ['1', '2', '2a', '3', '7', '9', '10', '13', '15', '17', '21', '24a']) {
      expect(why(key)).toEqual([]);
    }
    expect(problems(takeOff(route, edits(), '12'))).toEqual([
      { code: 'protected', step: '12', reason: 'answer_used' },
    ]);
    // With the step that uses its answer gone too, nothing holds it.
    const both = takeOff(route, takeOff(route, edits(), '15'), '12');
    expect(takeOffBlockers(route, takeOff(route, edits(), '15'), '12')).toEqual([]);
    expect(problems(both)).toEqual([]);
  });

  it('puts a step back as it was, and never gives its number to another step', () => {
    const v5 = buildRoute(route, takeOff(route, edits(), '9'), { version: 5 });
    expect(routeProblems(v5, editsOf(v5), ctx)).toEqual([]);
    const back = putBackEdit(v5, editsOf(v5), '9') as StepEdit;
    expect(back).toEqual(step(edits(), '9'));
    const e = withStep(editsOf(v5), back);
    expect(routeProblems(v5, e, ctx)).toEqual([]);
    expect(routeChanges(v5, e)).toEqual([
      { type: 'step_put_back', step: '9', name: 'Outsourcing' },
    ]);
    const v6 = buildRoute(v5, e, { version: 6 });
    expect(v6.retired_steps).toBeUndefined();
    expect(v6.steps.find((s) => s.key === '9')).toEqual(route.steps.find((s) => s.key === '9'));
    // A step that comes back loses what is no longer there to start after.
    const without5 = { ...editsOf(v5), steps: editsOf(v5).steps.filter((s) => s.key !== '5') };
    expect(putBackEdit(v5, without5, '9')!.startsAfter).toEqual([]);
    expect(putBackEdit(v5, editsOf(v5), '99')).toBeNull();
    // The route's own check refuses a number that is on the route and taken off it.
    expect(validateRoute({ ...v5, steps: [...v5.steps, ...v5.retired_steps!] }).join()).toContain(
      'Step 9 is defined twice',
    );
  });
});

describe('what a change is, in parts', () => {
  it('lists each step and stage changed, once', () => {
    let e = withStep(edits(), riskReview);
    e = change(e, '18', { startsAfter: ['17a'] });
    e = change(e, '14', { signer: 'rd_head', days: 12 });
    e = takeOff(route, e, '9');
    e = { ...e, stages: e.stages.map((s) => (s.no === 6 ? { ...s, name: 'Release' } : s)) };
    expect(problems(e)).toEqual([]);
    expect(routeChanges(route, e)).toEqual([
      { type: 'stage_renamed', stage: 6, from: 'Release and launch', to: 'Release' },
      { type: 'step_changed', step: '14', name: 'Market feedback', fields: ['signer', 'days'] },
      { type: 'step_changed', step: '18', name: 'Prototype approval', fields: ['startsAfter'] },
      { type: 'step_added', step: '17a', name: 'Risk review' },
      { type: 'step_taken_off', step: '9', name: 'Outsourcing' },
    ]);
    expect(routeChanges(route, edits())).toEqual([]);
  });

  it('counts a new order in a stage as one change, and a move to another stage as that step', () => {
    const e = edits();
    const at = e.steps.findIndex((s) => s.key === '7');
    [e.steps[at], e.steps[at + 1]] = [e.steps[at + 1]!, e.steps[at]!];
    expect(routeChanges(route, e)).toEqual([{ type: 'order_changed' }]);
    expect(
      buildRoute(route, e)
        .steps.map((s) => s.key)
        .slice(7, 10),
    ).toEqual(['6', '8', '7']);
    expect(routeChanges(route, change(edits(), '9', { stage: 3 }))).toEqual([
      { type: 'step_changed', step: '9', name: 'Outsourcing', fields: ['stage'] },
    ]);
    // Whatever order they are sent in, a route lists its steps stage by stage.
    expect(
      buildRoute(route, change(edits(), '9', { stage: 3 }))
        .steps.map((s) => s.key)
        .slice(10, 14),
    ).toEqual(['9', '10', '11', '12']);
  });
});

describe('what a step carries that the page only shows', () => {
  it('names the special rules of a step', () => {
    expect(specialRules(route, '12')).toEqual([
      { kind: 'question', name: 'Are the prototypes OK?' },
      { kind: 'question', name: 'Is a pre-clinical study needed?' },
    ]);
    expect(specialRules(route, '10')).toEqual([
      { kind: 'waits_for', name: 'Material received (implant)' },
      { kind: 'waits_for', name: 'Test licence recorded' },
    ]);
    expect(specialRules(route, '15')).toEqual([
      { kind: 'path', names: ['Study', 'Justification'] },
    ]);
    expect(specialRules(route, '5')).toEqual([{ kind: 'baseline' }]);
    expect(specialRules(route, '25')).toEqual([{ kind: 'launch' }]);
    expect(specialRules(route, 'C')).toEqual([{ kind: 'first' }]);
    expect(specialRules(route, '16')).toEqual([{ kind: 'corrective_raised' }]);
    expect(specialRules(route, '18')).toEqual([{ kind: 'corrective_closed' }]);
    expect(specialRules(route, '6').map((r) => r.kind)).toEqual(['records', 'records', 'outside']);
    // What a step waits for to open is not what it waits for to be handed in.
    expect(specialRules(route, '20').slice(0, 1)).toEqual([
      { kind: 'hands_in_after', name: 'Follow-up complete' },
    ]);
    expect(specialRules(route, '21')).toEqual([
      { kind: 'waits_for', name: 'Trial surgeries complete' },
    ]);
    expect(specialRules(route, '7')).toEqual([]);
    expect(specialRules(route, '99')).toEqual([]);
  });
});
