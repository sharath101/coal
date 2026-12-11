import { describe, expect, it } from 'vitest';
import { StepDefinition, parseRoute, type RouteDefinition } from './definition';
import { apply, startRun, type Action, type RunState } from './engine';
import { loadRoute } from './files';
import { startedStage, takeRoute, type TakeOutcome } from './follow';

const v4 = loadRoute('rnd-route', 4);
const BOARD = ['board-md', 'board-ceo'];

/** A project being walked through its route, which can change under it. */
class Project {
  route: RouteDefinition;
  state: RunState;
  constructor(route: RouteDefinition = v4) {
    this.route = route;
    this.state = startRun(route).state;
  }

  do(action: Action): this {
    this.state = apply(this.route, this.state, action).state;
    return this;
  }

  finish(...keys: string[]): this {
    for (const key of keys) {
      const step = this.route.steps.find((s) => s.key === key)!;
      this.do({ type: 'submit', step: key, signers: step.all_must_sign ? BOARD : [] });
      if (!step.signer) continue;
      for (const by of step.all_must_sign ? BOARD : ['signer']) {
        this.do({ type: 'approve', step: key, by });
      }
    }
    return this;
  }

  /** From Go to the Action plan being signed: steps 6 to 9 are open. */
  toDesign(): this {
    return this.finish('1', '2', '2a', '3', '4', '5');
  }

  /** From Go to the review meeting being signed: step 13 is open. */
  toTesting(): this {
    this.toDesign().finish('6', '7', '8', '9');
    for (const m of [
      'material_received_implant',
      'material_received_instrument',
      'test_licence_recorded',
    ]) {
      this.do({ type: 'record_milestone', milestone: m });
    }
    this.finish('10', '11');
    this.do({ type: 'decide', step: '12', decision: 'prototypes_ok', value: 'yes' });
    this.do({ type: 'decide', step: '12', decision: 'preclinical_needed', value: 'no' });
    return this.finish('12');
  }

  /** From Go to the prototype being approved: step 19 is open. */
  toTrials(): this {
    return this.toTesting().finish('13', '14', '15', '16', '17', '18');
  }

  /** Takes a changed route for the stages it has not started. */
  take(to: RouteDefinition): TakeOutcome {
    const outcome = takeRoute(this.route, to, this.state);
    if (outcome.taken) {
      this.route = outcome.route;
      this.state = outcome.state;
    }
    return outcome;
  }

  /** From Go to the launch step being open: every stage is started. */
  toLaunch(): this {
    this.toTrials().finish('19');
    for (const m of [
      'trial_surgeries_complete',
      'follow_up_complete',
      'positive_feedback_threshold',
    ]) {
      this.do({ type: 'record_milestone', milestone: m });
    }
    return this.finish('20', '21', '22', '23', '24a', '24b');
  }

  step(key: string) {
    return this.route.steps.find((s) => s.key === key);
  }

  status(key: string) {
    return this.state.steps[key]?.status;
  }

  open() {
    return this.route.steps
      .map((s) => s.key)
      .filter((k) => ['in_progress', 'in_review', 'returned'].includes(this.status(k)!));
  }
}

/** The route in use after a made-up change: a copy of `from` with its steps changed, checked like any route. */
const changed = (
  from: RouteDefinition,
  change: (steps: StepDefinition[], route: RouteDefinition) => void,
): RouteDefinition => {
  const next = structuredClone(from);
  next.version = from.version + 1;
  change(next.steps, next);
  return parseRoute(next);
};
const at = (steps: StepDefinition[], key: string) => steps.find((s) => s.key === key)!;
const without = (steps: StepDefinition[], key: string) => {
  steps.splice(
    steps.findIndex((s) => s.key === key),
    1,
  );
};
/** A made-up new step, with an id of its own as the route page gives one. */
const made = (key: string, id: string, stage: number, after: string[]): StepDefinition =>
  StepDefinition.parse({
    key,
    id,
    name: `Made-up step ${key}`,
    stage,
    default_days: 3,
    doers: ['rd_lead'],
    signer: 'rd_head',
    starts_when: after.map((k) => ({ step_approved: k })),
  });

describe('how far a project has started', () => {
  it('is the furthest stage with a step that has opened', () => {
    expect(startedStage(v4, new Project().state)).toBe(1);
    expect(startedStage(v4, new Project().toDesign().state)).toBe(2);
    expect(startedStage(v4, new Project().toTesting().state)).toBe(4);
    expect(startedStage(v4, new Project().toLaunch().state)).toBe(6);
    // Step 2a of stage 1 is still open while the project designs: it has started stage 2 all the same.
    const lingering = new Project().finish('1', '2', '3', '4', '5');
    expect(lingering.status('2a')).toBe('in_progress');
    expect(startedStage(v4, lingering.state)).toBe(2);
    // A stage whose work was sent back is still a started stage.
    const sentBack = new Project().toTesting().do({ type: 'send_back', from: '13', to: '7' });
    expect(sentBack.status('13')).toBe('locked');
    expect(startedStage(v4, sentBack.state)).toBe(4);
  });
});

describe('a change in a stage the project has started', () => {
  it('changes nothing in the project, whatever changed and whatever the step is doing', () => {
    const p = new Project().toDesign();
    const before = structuredClone(p.state);
    const to = changed(v4, (steps) => {
      at(steps, '7').doers = ['design_engineer']; // open
      at(steps, '9').signer = 'vp'; // open
      at(steps, '6').name = 'Raw material and tooling'; // open
      at(steps, '3').default_days = 12; // finished
      at(steps, '8').starts_when = [{ step_approved: '5' }, { step_approved: '6' }]; // open
    });
    const outcome = p.take(to);
    expect(outcome).toMatchObject({
      taken: true,
      same: true,
      fromStage: 3,
      added: [],
      removed: [],
      replaced: [],
      effects: [],
    });
    expect(p.state).toEqual(before);
    for (const key of ['3', '6', '7', '8', '9']) expect(p.step(key)).toEqual(at(v4.steps, key));
  });

  it('leaves a step that is still waiting in a started stage as it was', () => {
    // The project is at step 13: steps 14 to 18 of stage 4 have not opened, and stage 4 has started.
    const p = new Project().toTesting();
    const to = changed(v4, (steps) => {
      at(steps, '16').signer = 'vp';
      at(steps, '16').doers = ['rd_head'];
    });
    expect(p.take(to)).toMatchObject({ taken: true, same: true });
    expect(p.step('16')).toEqual(at(v4.steps, '16'));
    // A project that has not started stage 4 takes it.
    const earlier = new Project().toDesign();
    expect(earlier.take(to)).toMatchObject({ taken: true, same: false });
    expect(earlier.step('16')).toMatchObject({ signer: 'vp', doers: ['rd_head'] });
  });

  it('does not give the project a step added inside a started stage, and joins around it', () => {
    const p = new Project().toTesting();
    const to = changed(v4, (steps) => {
      steps.push(made('18a', 's-approval-note', 4, ['18']));
      at(steps, '19').starts_when = [{ step_approved: '18a' }];
      at(steps, '19').send_back = [{ to: ['18a'], decided_by: 'rd_head' }];
    });
    const outcome = p.take(to);
    expect(outcome).toMatchObject({ taken: true, added: [], removed: [] });
    expect(p.step('18a')).toBeUndefined();
    // Step 19 waits for what the missing step waited for, and can't send work back to it.
    expect(p.step('19')!.starts_when).toEqual([{ step_approved: '18' }]);
    expect(p.step('19')!.send_back).toEqual([]);
    p.finish('13', '14', '15', '16', '17', '18');
    expect(p.open()).toEqual(['19']);
  });

  it('keeps a step taken off the route in a project that had started its stage', () => {
    const to = changed(v4, (steps) => {
      without(steps, '9');
      without(steps, '17');
      at(steps, '18').starts_when = [{ step_approved: '16' }];
      at(steps, '18').send_back[0]!.to = at(steps, '18').send_back[0]!.to.filter((k) => k !== '17');
    });
    const p = new Project().toDesign();
    expect(p.take(to)).toMatchObject({ taken: true, removed: ['17'] });
    // Step 9 is open and stays, as any step of the project; step 17, in a later stage, is gone.
    expect(p.step('9')).toEqual(at(v4.steps, '9'));
    expect(p.status('9')).toBe('in_progress');
    expect(p.step('17')).toBeUndefined();
    expect(p.status('17')).toBe('cancelled');
    p.finish('9');
    expect(p.status('9')).toBe('approved');
    // A project that has started neither stage has neither step.
    const fresh = new Project();
    expect(fresh.take(to)).toMatchObject({ taken: true, removed: ['9', '17'] });
    fresh.finish('1', '2', '2a', '3', '4', '5');
    expect(fresh.open()).toEqual(['6', '7', '8']);
  });
});

describe('a change in a stage the project has not started', () => {
  it('is taken as the route in use has it, and runs from there', () => {
    const p = new Project().toDesign();
    const to = changed(v4, (steps) => {
      at(steps, '14').signer = 'rd_head';
      steps.push(made('17a', 's-risk-review', 4, ['17']));
      at(steps, '18').starts_when = [{ step_approved: '17a' }];
    });
    const outcome = p.take(to);
    expect(outcome).toMatchObject({
      taken: true,
      same: false,
      fromStage: 3,
      added: ['17a'],
      removed: [],
      effects: [],
    });
    expect(p.step('14')!.signer).toBe('rd_head');
    expect(p.status('17a')).toBe('locked');
    expect(p.open()).toEqual(['6', '7', '8', '9']);
    // The steps it keeps are in their own order, and the taken ones follow by stage.
    expect(p.route.steps.map((s) => s.key).slice(-11, -8)).toEqual(['17', '18', '17a']);
  });

  it('opens at once a taken step whose turn has already come', () => {
    const p = new Project().toDesign();
    const to = changed(v4, (steps) => steps.push(made('9b', 's-supplier-audit', 3, ['5'])));
    const outcome = p.take(to);
    expect(outcome.taken && outcome.effects).toEqual([
      { type: 'step.ready', step: '9b', iteration: 1, path: null },
    ]);
    expect(p.status('9b')).toBe('in_progress');
    expect(startedStage(p.route, p.state)).toBe(3);
  });

  it('carries a prerequisite through a step the project does not have', () => {
    const p = new Project().toTrials();
    const to = changed(v4, (steps) => {
      const review = made('20a', 's-trial-review', 5, []);
      review.starts_when = [{ milestone_reached: 'trial_surgeries_complete' }];
      steps.push(review);
      at(steps, '21').starts_when = [{ step_approved: '20a' }];
    });
    expect(p.take(to)).toMatchObject({ taken: true, added: [] });
    // Stage 5 has started, so the project has no step 20a: step 21 waits for the trials, as 20a did.
    expect(p.step('21')!.starts_when).toEqual([{ milestone_reached: 'trial_surgeries_complete' }]);
  });

  it('does a step that was moved into a started stage at its next stage, so no step is lost', () => {
    // Step 19 moves from stage 5 into stage 4, which this project has started.
    const to = changed(v4, (steps) => {
      at(steps, '19').stage = 4;
    });
    const p = new Project().toTesting();
    expect(p.take(to)).toMatchObject({ taken: true, removed: [] });
    expect(p.step('19')).toMatchObject({ stage: 5, starts_when: [{ step_approved: '18' }] });
    // Moved the other way: a project that has the step in a started stage keeps it there.
    const later = changed(v4, (steps) => {
      at(steps, '9').stage = 3;
    });
    const has = new Project().toDesign();
    expect(has.take(later)).toMatchObject({ taken: true, same: true });
    expect(has.step('9')!.stage).toBe(2);
    const hasNot = new Project();
    hasNot.take(later);
    expect(hasNot.step('9')!.stage).toBe(3);
    expect(hasNot.route.steps.filter((s) => s.key === '9')).toHaveLength(1);
  });

  it('settles the launch by the step the project has', () => {
    const to = changed(v4, (steps, route) => {
      at(steps, '25').signer = null;
      route.run.completed_when = { step_done: '25' };
    });
    const early = new Project().toDesign();
    early.take(to);
    expect(early.route.run.completed_when).toEqual({ step_done: '25' });
    // In stage 6 the project keeps its own launch step, which the VP signs.
    const late = new Project().toLaunch();
    expect(late.open()).toEqual(['25']);
    expect(late.take(to)).toMatchObject({ taken: true, same: true });
    expect(late.route.run.completed_when).toEqual({ step_approved: '25' });
    // Signed by the VP, the project is launched; with every step finished, it is closed too.
    late.finish('25');
    expect(late.state.status).toBe('closed');
  });
});

describe('a number given to another step', () => {
  const replaced = changed(v4, (steps) => {
    without(steps, '9');
    steps.push(made('9', 's-supplier-check', 2, ['5']));
  });

  it('is the new step in a project that had not started its stage', () => {
    const p = new Project();
    expect(p.take(replaced)).toMatchObject({ taken: true, replaced: ['9'], added: [] });
    expect(p.step('9')).toMatchObject({ id: 's-supplier-check', name: 'Made-up step 9' });
    expect(p.status('9')).toBe('locked');
  });

  it('stays the old step in a project that had started its stage', () => {
    const p = new Project().toDesign();
    expect(p.take(replaced)).toMatchObject({ taken: true, same: true, replaced: [] });
    expect(p.step('9')).toEqual(at(v4.steps, '9'));
    expect(p.route.steps.filter((s) => s.key === '9')).toHaveLength(1);
  });

  it('is never mistaken for the old step by what waits for it', () => {
    // The new step 9 is in stage 4 and step 14 waits for it. A project that keeps the old step 9
    // can't hold a second step 9, so step 14 waits for what the new one waited for: step 13.
    const to = changed(v4, (steps) => {
      without(steps, '9');
      steps.push(made('9', 's-field-check', 4, ['13']));
      at(steps, '14').starts_when = [{ step_approved: '9' }];
    });
    const p = new Project().toDesign();
    expect(p.take(to)).toMatchObject({ taken: true, replaced: [] });
    expect(p.step('9')).toEqual(at(v4.steps, '9'));
    expect(p.step('14')!.starts_when).toEqual([{ step_approved: '13' }]);
  });
});

describe('taking a change, whatever the project is doing', () => {
  const to = changed(v4, (steps) => steps.push(made('9b', 's-supplier-audit', 3, ['5'])));

  it('is taken on hold, and opens what is ready when the project is resumed', () => {
    const p = new Project().toDesign().do({ type: 'hold' });
    expect(p.take(to)).toMatchObject({ taken: true, added: ['9b'], effects: [] });
    expect(p.status('9b')).toBe('locked');
    p.do({ type: 'resume' });
    expect(p.status('9b')).toBe('in_progress');
  });

  it('is not taken by a project that has ended', () => {
    const dropped = new Project().toDesign().do({ type: 'drop' });
    expect(dropped.take(to)).toEqual({ taken: false, reason: 'ended', problems: [] });
    expect(dropped.route).toBe(v4);
  });

  it('changes nothing when it is taken twice', () => {
    const p = new Project().toDesign();
    p.take(to);
    const route = structuredClone(p.route);
    const state = structuredClone(p.state);
    expect(p.take(to)).toMatchObject({ taken: true, same: true, added: [], effects: [] });
    expect(p.route).toEqual(route);
    expect(p.state).toEqual(state);
  });

  it('leaves the project as it is when the two routes cannot be joined', () => {
    const broken = structuredClone(to);
    at(broken.steps, '14').checkpoint = true;
    at(broken.steps, '14').signer = null;
    const p = new Project().toDesign();
    const outcome = p.take(broken);
    expect(outcome).toMatchObject({ taken: false, reason: 'invalid' });
    expect(outcome.taken || outcome.problems.join()).toContain('a checkpoint needs a signer');
    expect(p.route).toBe(v4);
  });
});
