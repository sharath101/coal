import { describe, expect, it } from 'vitest';
import { makeCalendar } from '../rules/calendar';
import {
  comesOn,
  DEFAULT_WHATSAPP_SETTINGS as START,
  deliveryOf,
  mayWrite,
  messagesPerDay,
  repeatsToday,
  settingsProblems,
  SETTABLE_TOPICS,
  summaryWait,
  timeOfInstant,
  WhatsAppSettings,
} from './settings';

// Fri 25 Dec 2026 is a holiday.
const cal = makeCalendar([{ date: '2026-12-25', isWorkingDay: false }]);

describe('the settings COAL starts with', () => {
  it('are valid, and say how each thing that can be set is told', () => {
    expect(WhatsAppSettings.parse(START)).toEqual(START);
    expect(settingsProblems(START)).toEqual([]);
    for (const topic of SETTABLE_TOPICS) expect(START.alerts[topic]).toBeDefined();
  });

  it('send new work at once whatever is set, and reminders inside the summary', () => {
    const quiet = structuredClone(START);
    for (const topic of SETTABLE_TOPICS) quiet.alerts[topic] = { everyone: 'bell', roles: {} };
    expect(deliveryOf(quiet, 'new_work', 'pme')).toBe('now');
    expect(deliveryOf(quiet, 'request', 'pme')).toBe('now');
    expect(deliveryOf(quiet, 'to_sign', 'pme')).toBe('bell');
    expect(deliveryOf(START, 'due', 'pme')).toBe('summary');
    expect(deliveryOf(START, 'late', 'board')).toBe('now');
  });

  it('leave nothing of the Board waiting for its weekly summary that is late', () => {
    expect(summaryWait(START, 'board')).toBe('days');
    expect(summaryWait(START, 'pme')).toBe('day');
    expect(summaryWait({ ...START, summaries: [] }, 'pme')).toBe('never');
  });
});

describe('when a summary comes', () => {
  it('comes every working day, never on a day off', () => {
    expect(comesOn({ every: 'working_day' }, '2026-12-24', cal)).toBe(true);
    expect(comesOn({ every: 'working_day' }, '2026-12-25', cal)).toBe(false);
    expect(comesOn({ every: 'working_day' }, '2026-12-26', cal)).toBe(false);
  });

  it('moves a week’s summary to the next working day when its day is a holiday', () => {
    const friday = { every: 'weekdays', days: [5] } as const;
    const when = { ...friday, days: [...friday.days] };
    expect(comesOn(when, '2026-12-18', cal)).toBe(true);
    expect(comesOn(when, '2026-12-25', cal)).toBe(false);
    expect(comesOn(when, '2026-12-28', cal)).toBe(true);
    expect(comesOn(when, '2026-12-29', cal)).toBe(false);
  });

  it('comes on its day of the month, or after the weekend', () => {
    expect(comesOn({ every: 'month', day: 1 }, '2026-12-01', cal)).toBe(true);
    // 5 Dec 2026 is a Saturday.
    expect(comesOn({ every: 'month', day: 5 }, '2026-12-07', cal)).toBe(true);
    expect(comesOn({ every: 'month', day: 5 }, '2026-12-08', cal)).toBe(false);
  });
});

describe('the hours', () => {
  it('are Indian time, on working days', () => {
    expect(timeOfInstant(new Date('2026-12-24T03:00:00Z'))).toBe('08:30');
    expect(mayWrite(START, '2026-12-24', '08:30', cal)).toBe(true);
    expect(mayWrite(START, '2026-12-24', '08:29', cal)).toBe(false);
    expect(mayWrite(START, '2026-12-24', '19:00', cal)).toBe(false);
    expect(mayWrite(START, '2026-12-25', '10:00', cal)).toBe(false);
  });
});

describe('late work', () => {
  it('comes up again as often as it is set to', () => {
    const days = (repeat: Parameters<typeof repeatsToday>[0]) =>
      [0, 1, 2, 3, 4, 5, 6].filter((d) => repeatsToday(repeat, d));
    expect(days('once')).toEqual([1]);
    expect(days('every_day')).toEqual([1, 2, 3, 4, 5, 6]);
    expect(days('every_second_day')).toEqual([1, 3, 5]);
    expect(days('every_week')).toEqual([1, 6]);
  });
});

describe('what is wrong with settings', () => {
  it('says each reason', () => {
    const [first] = START.summaries;
    const bad: WhatsAppSettings = {
      ...START,
      hours: { from: '09:00', to: '08:00' },
      summaries: [
        { ...first!, id: 'a', name: 'My day', roles: [], parts: [], at: '07:00' },
        { ...first!, id: 'b', name: 'my day', roles: ['nobody'], at: '07:30' },
      ],
    };
    expect(settingsProblems(bad, ['pme', 'board']).map((p) => p.code)).toEqual([
      'hours_reversed',
      'summary_no_roles',
      'summary_empty',
      'summary_outside_hours',
      'summary_outside_hours',
      'summary_same_name',
      'unknown_role',
    ]);
  });
});

describe('about how many messages that makes', () => {
  const rates = { new_work: 0.6, to_sign: 0.5, due: 2, late: 3, project: 1 };

  it('counts new work, what is told at once and the summaries', () => {
    // 0.6 new + 0.5 to sign + 1 summary a day.
    expect(messagesPerDay(START, 'pme', rates)).toBeCloseTo(2.1);
  });

  it('never counts more than the day’s limit besides new work', () => {
    const loud = structuredClone(START);
    for (const topic of SETTABLE_TOPICS) loud.alerts[topic] = { everyone: 'now', roles: {} };
    expect(messagesPerDay(loud, 'pme', { ...rates, project: 50 })).toBeCloseTo(0.6 + 3 + 1);
  });

  it('counts two summaries that come together as one', () => {
    // The week in R&D for the VP: one a day, and one more on Fridays at another time.
    expect(messagesPerDay(START, 'vp', {})).toBeCloseTo(1.2);
    const together = structuredClone(START);
    together.summaries[1]!.at = '08:30';
    expect(messagesPerDay(together, 'vp', {})).toBeCloseTo(1);
  });
});
