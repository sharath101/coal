import { describe, expect, it } from 'vitest';
import { makeCalendar } from './calendar';
import {
  daysPerTask,
  inWindow,
  loadNow,
  MEASURE_PERIODS,
  monthlySeries,
  onTimeRate,
  openLoad,
  percentOf,
  periodWindows,
  reworkRate,
  signatureLoad,
  signingMeasures,
  toAssignLoad,
  SMALL_SAMPLE,
  workMeasures,
  type ClosedTask,
} from './measures';

const cal = makeCalendar();
const task = (
  firstDueOn: string | null,
  doneOn: string,
  createdOn = '2026-11-02',
  kind = 'work',
): ClosedTask => ({ kind, createdOn, firstDueOn, doneOn });

describe('the measures', () => {
  it('counts a task on time when it is done by its first due date', () => {
    expect(onTimeRate([task('2026-11-09', '2026-11-09'), task('2026-11-09', '2026-11-10')])).toBe(
      0.5,
    );
  });

  it('leaves out tasks with no due date and signatures, and has no rate without tasks', () => {
    expect(
      onTimeRate([
        task(null, '2026-11-09'),
        task('2026-11-09', '2026-11-12', '2026-11-02', 'sign'),
      ]),
    ).toBeNull();
    expect(onTimeRate([])).toBeNull();
  });

  it('compares working days taken with working days planned', () => {
    // Opened Monday, planned for Friday (4 days), done the next Tuesday (6 days).
    expect(daysPerTask(cal, [task('2026-11-06', '2026-11-10')])).toEqual({ actual: 6, planned: 4 });
    expect(daysPerTask(cal, [])).toBeNull();
  });

  it('measures how signatures are answered: how many, how long each waited, how many in time', () => {
    // Asked on Monday: answered on Wednesday (2 working days) and on the next Monday (5).
    const answered = [
      { requestedOn: '2026-11-02', answeredOn: '2026-11-04' },
      { requestedOn: '2026-11-02', answeredOn: '2026-11-09' },
    ];
    expect(signingMeasures(cal, answered, 3)).toEqual({
      answered: 2,
      averageDays: 3.5,
      inWindow: { n: 1, of: 2 },
    });
    expect(signingMeasures(cal, [], 3)).toEqual({
      answered: 0,
      averageDays: null,
      inWindow: { n: 0, of: 0 },
    });
  });

  it('sums up finished work: how much, how much on time, and how late the rest was', () => {
    const done = [
      task('2026-11-06', '2026-11-06'),
      // Due Friday, done the next Tuesday and the Wednesday after: 2 and 3 working days late.
      task('2026-11-06', '2026-11-10'),
      task('2026-11-06', '2026-11-11'),
      task(null, '2026-11-11'),
      task('2026-11-05', '2026-11-20', '2026-11-02', 'sign'),
    ];
    expect(workMeasures(cal, done)).toMatchObject({
      finished: 4,
      onTime: { n: 1, of: 3 },
      lateDays: { average: 2.5, worst: 3 },
    });
    expect(workMeasures(cal, [task('2026-11-06', '2026-11-06')]).lateDays).toBeNull();
    expect(workMeasures(cal, [])).toEqual({
      finished: 0,
      onTime: { n: 0, of: 0 },
      lateDays: null,
      daysPerTask: null,
    });
  });

  it('shows a share as a percentage only when it is counted from enough', () => {
    expect(percentOf({ n: 2, of: 3 })).toBeNull();
    expect(percentOf({ n: 0, of: 0 })).toBeNull();
    expect(percentOf({ n: 4, of: SMALL_SAMPLE })).toBe(80);
    expect(percentOf({ n: 9, of: 11 })).toBe(82);
  });

  it('counts what is open now: late work, the worst of it, and what is with a signer', () => {
    const open = (dueOn: string | null, status = 'open', kind = 'work') => ({
      kind,
      status,
      dueOn,
    });
    const load = loadNow(
      cal,
      [
        open('2026-11-02'),
        open('2026-11-06'),
        open('2026-11-12'),
        open('2026-11-20'),
        open(null),
        // Handed in: its date has passed, but it waits for the signer, so it is not late.
        open('2026-11-03', 'waiting'),
        // A signature is counted on its own.
        open('2026-11-03', 'open', 'sign'),
      ],
      '2026-11-10',
      '2026-11-15',
    );
    // The oldest was due on Monday the 2nd: 6 working days before Tuesday the 10th.
    expect(load).toEqual({ open: 6, late: 2, oldestLateDays: 6, dueThisWeek: 1, withSigner: 1 });
    expect(loadNow(cal, [], '2026-11-10', '2026-11-15')).toEqual({
      open: 0,
      late: 0,
      oldestLateDays: 0,
      dueThisWeek: 0,
      withSigner: 0,
    });
  });

  it('counts the signatures waiting, the late ones and how long the oldest has waited', () => {
    expect(
      signatureLoad(
        [
          { askedOn: '2026-11-02', dueOn: '2026-11-05' },
          { askedOn: '2026-11-09', dueOn: '2026-11-12' },
          { askedOn: '2026-11-09', dueOn: null },
        ],
        '2026-11-10',
      ),
    ).toEqual({ waiting: 3, late: 1, oldestDays: 8 });
    expect(signatureLoad([], '2026-11-10')).toEqual({ waiting: 0, late: 0, oldestDays: 0 });
  });

  it('counts the work waiting to be given to someone, the late part and how long the oldest has waited', () => {
    expect(
      toAssignLoad(
        [
          { since: '2026-11-02', dueOn: '2026-11-06' },
          { since: '2026-11-09', dueOn: '2026-11-20' },
          { since: '2026-11-10', dueOn: null },
        ],
        '2026-11-10',
      ),
    ).toEqual({ waiting: 3, late: 1, oldestDays: 8 });
    expect(toAssignLoad([], '2026-11-10')).toEqual({ waiting: 0, late: 0, oldestDays: 0 });
  });

  it('gives the period that ends today and the one before it', () => {
    expect(periodWindows('3m', '2026-12-03')).toEqual({
      current: { from: '2026-09-04', to: '2026-12-03' },
      previous: { from: '2026-06-06', to: '2026-09-03' },
    });
    expect(MEASURE_PERIODS).toEqual(['3m', '6m', '12m']);
    expect(inWindow('2026-09-04', periodWindows('3m', '2026-12-03').current)).toBe(true);
    expect(inWindow('2026-09-03', periodWindows('3m', '2026-12-03').current)).toBe(false);
  });

  it('puts finished work into calendar months, the current one last', () => {
    const series = monthlySeries(
      [
        task('2026-10-09', '2026-10-09'),
        task('2026-10-09', '2026-10-12'),
        task(null, '2026-12-01'),
        task('2026-12-01', '2026-12-01', '2026-11-02', 'sign'),
        task('2025-12-01', '2025-12-01'),
      ],
      '2026-12-03',
      3,
    );
    expect(series).toEqual([
      { month: '2026-10', onTime: 1, late: 1, undated: 0 },
      { month: '2026-11', onTime: 0, late: 0, undated: 0 },
      { month: '2026-12', onTime: 0, late: 0, undated: 1 },
    ]);
    // Across a new year.
    expect(monthlySeries([], '2026-01-15', 3).map((m) => m.month)).toEqual([
      '2025-11',
      '2025-12',
      '2026-01',
    ]);
  });

  it('works out the share returned', () => {
    expect(reworkRate(4, 1)).toBe(0.25);
    expect(reworkRate(0, 0)).toBeNull();
  });

  it('counts open tasks and the overdue ones', () => {
    expect(
      openLoad([{ dueOn: '2026-11-01' }, { dueOn: '2026-11-20' }, { dueOn: null }], '2026-11-10'),
    ).toEqual({
      open: 3,
      overdue: 1,
    });
  });
});
