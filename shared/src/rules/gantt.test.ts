import { describe, expect, it } from 'vitest';
import { ganttBar, ganttMonths, ganttSpan, ganttWeeks, ganttWindow, type GanttStep } from './gantt';

const TODAY = '2026-12-06';

const step = (over: Partial<GanttStep>): GanttStep => ({
  status: 'in_progress',
  plannedStart: null,
  plannedEnd: null,
  forecastStart: null,
  forecastEnd: null,
  ...over,
});

describe("a step's bar on the Gantt chart", () => {
  it('is one part, in time, for a step finished by its planned end', () => {
    const bar = ganttBar(
      step({
        status: 'approved',
        plannedStart: '2026-11-18',
        plannedEnd: '2026-11-25',
        forecastStart: '2026-11-18',
        forecastEnd: '2026-11-20',
      }),
      TODAY,
    );
    expect(bar.plan).toEqual({ start: '2026-11-18', end: '2026-11-25' });
    expect(bar.parts).toEqual([
      { start: '2026-11-18', end: '2026-11-20', late: false, ahead: false },
    ]);
  });

  it('marks as late only the days after the planned end of a step that finished late', () => {
    const bar = ganttBar(
      step({
        status: 'approved',
        plannedStart: '2026-11-02',
        plannedEnd: '2026-11-10',
        forecastStart: '2026-11-02',
        forecastEnd: '2026-11-13',
      }),
      TODAY,
    );
    expect(bar.parts).toEqual([
      { start: '2026-11-02', end: '2026-11-10', late: false, ahead: false },
      { start: '2026-11-11', end: '2026-11-13', late: true, ahead: false },
    ]);
  });

  it('cuts an open step at its planned end and at today', () => {
    const bar = ganttBar(
      step({
        plannedStart: '2026-11-23',
        plannedEnd: '2026-12-02',
        forecastStart: '2026-11-23',
        forecastEnd: '2026-12-11',
      }),
      TODAY,
    );
    expect(bar.parts).toEqual([
      { start: '2026-11-23', end: '2026-12-02', late: false, ahead: false },
      { start: '2026-12-03', end: '2026-12-06', late: true, ahead: false },
      { start: '2026-12-07', end: '2026-12-11', late: true, ahead: true },
    ]);
  });

  it('shows the days to come of an open step that is in time as expected, not late', () => {
    const bar = ganttBar(
      step({
        plannedStart: '2026-11-30',
        plannedEnd: '2026-12-14',
        forecastStart: '2026-11-30',
        forecastEnd: '2026-12-14',
      }),
      TODAY,
    );
    expect(bar.parts).toEqual([
      { start: '2026-11-30', end: '2026-12-06', late: false, ahead: false },
      { start: '2026-12-07', end: '2026-12-14', late: false, ahead: true },
    ]);
  });

  it('shows a step that has not started as expected throughout, today included', () => {
    const bar = ganttBar(
      step({ status: 'locked', forecastStart: TODAY, forecastEnd: '2026-12-11' }),
      TODAY,
    );
    expect(bar.plan).toBeNull();
    expect(bar.parts).toEqual([{ start: TODAY, end: '2026-12-11', late: false, ahead: true }]);
  });

  it('shows a waiting step expected wholly after its planned end as late throughout', () => {
    const bar = ganttBar(
      step({
        status: 'locked',
        plannedStart: '2027-03-10',
        plannedEnd: '2027-03-20',
        forecastStart: '2027-10-15',
        forecastEnd: '2027-10-26',
      }),
      TODAY,
    );
    expect(bar.parts).toEqual([
      { start: '2027-10-15', end: '2027-10-26', late: true, ahead: true },
    ]);
  });

  it('gives a step that started and ended on one day a one-day bar', () => {
    const bar = ganttBar(
      step({ status: 'done', forecastStart: '2026-11-18', forecastEnd: '2026-11-18' }),
      TODAY,
    );
    expect(bar.parts).toEqual([
      { start: '2026-11-18', end: '2026-11-18', late: false, ahead: false },
    ]);
  });

  it('draws nothing for a step the project does not have to do', () => {
    const bar = ganttBar(
      step({
        status: 'cancelled',
        plannedStart: '2026-11-18',
        plannedEnd: '2026-11-25',
        forecastStart: '2026-11-18',
        forecastEnd: '2026-11-18',
      }),
      TODAY,
    );
    expect(bar).toEqual({ plan: null, parts: [] });
  });

  it('keeps the plan of a step that has no expected dates yet', () => {
    const bar = ganttBar(
      step({ status: 'locked', plannedStart: '2027-01-04', plannedEnd: '2027-01-15' }),
      TODAY,
    );
    expect(bar).toEqual({ plan: { start: '2027-01-04', end: '2027-01-15' }, parts: [] });
  });
});

describe("the chart's window", () => {
  it('is the whole months that hold every date', () => {
    expect(ganttWindow(['2026-11-18', null, '2027-02-03', undefined])).toEqual({
      start: '2026-11-01',
      end: '2027-02-28',
      days: 120,
    });
  });

  it('is nothing when there is no date', () => {
    expect(ganttWindow([null, undefined])).toBeNull();
  });

  it('lists its months across a year end, with their lengths', () => {
    const window = ganttWindow(['2026-12-10', '2027-02-01']);
    expect(window && ganttMonths(window)).toEqual([
      { month: '2026-12', start: '2026-12-01', days: 31 },
      { month: '2027-01', start: '2027-01-01', days: 31 },
      { month: '2027-02', start: '2027-02-01', days: 28 },
    ]);
  });

  it('lists its Mondays', () => {
    const window = ganttWindow(['2026-12-06']);
    expect(window && ganttWeeks(window)).toEqual([
      '2026-12-07',
      '2026-12-14',
      '2026-12-21',
      '2026-12-28',
    ]);
    // A window that starts on a Monday starts with that Monday.
    const june = ganttWindow(['2026-06-10']);
    expect(june && ganttWeeks(june)[0]).toBe('2026-06-01');
  });

  it('places a stretch of days as shares of its width', () => {
    const window = ganttWindow(['2026-11-10']);
    if (!window) throw new Error('no window');
    expect(ganttSpan(window, '2026-11-01', '2026-11-30')).toEqual({ left: 0, width: 1 });
    expect(ganttSpan(window, '2026-11-16')).toEqual({ left: 15 / 30, width: 1 / 30 });
  });
});
