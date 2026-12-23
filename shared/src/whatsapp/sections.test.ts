import { describe, expect, it } from 'vitest';
import type { WidgetData, WidgetRow } from '../schemas/widgets';
import {
  checkpointsSection,
  delaysSection,
  measuresSection,
  myWorkSection,
  newsSection,
  projectsSection,
  teamSection,
} from './sections';
import type { Saying, WorkFacts } from './text';

const TODAY = '2026-11-27';
const say = (level: Saying['level'] = 'everything'): Saying => ({ level, today: TODAY });

const row = (r: Partial<WidgetRow> & { id: string; title: string }): WidgetRow => ({
  subtitle: null,
  link: null,
  tone: 'neutral',
  badges: [],
  group: null,
  cells: {},
  actions: [],
  ref: {},
  ...r,
});
const data = (
  key: WidgetData['key'],
  counts: Record<string, number | null>,
  rows: WidgetRow[],
): WidgetData => ({
  key,
  view: 'expanded',
  asOf: '2026-11-27T03:00:00.000Z',
  counts: Object.entries(counts).map(([k, value]) => ({
    key: k,
    value,
    tone: 'neutral',
    opens: null,
  })),
  rows,
  tabs: [],
  tab: null,
  total: rows.length,
  breakdown: null,
});

const work = (id: string, w: Partial<WorkFacts> = {}): WorkFacts => ({
  id: `task:${id}`,
  title: 'Work on step 7: Implant design',
  typed: false,
  project: { code: 'SPN-26-004', name: 'Interbody cage' },
  step: { key: '7', name: 'Implant design' },
  due: TODAY,
  daysLate: 0,
  by: null,
  path: '/projects/p?step=7',
  ...w,
});

describe('what needs me', () => {
  it('lists the late first, then today, to sign and to give out', () => {
    const { section, options } = myWorkSection(
      {
        tasks: [
          work('a'),
          work('b', { title: 'Rerun the FEA', typed: true, daysLate: 2, due: '2026-11-25' }),
          work('c', { due: '2026-12-01' }),
        ],
        toSign: [work('d', { title: 'Sign off step 6: Raw material', step: null })],
        toAssign: [work('e', { title: 'Work on step 8: Instrument design' })],
        toConfirm: 1,
        laterThisWeek: 1,
      },
      say(),
    );
    expect(section.lines).toEqual([
      '1. Rerun the FEA · SPN-26-004, step 7 · 🔴 2 working days late',
      '2. Step 7, Implant design · SPN-26-004 · due today',
      '3. Sign off step 6, Raw material · SPN-26-004 · due today',
      '4. Give out: Step 8, Instrument design · SPN-26-004 · due today',
      '1 delay to confirm the reason of',
      '1 more due this week',
    ]);
    expect(section.matters).toBe(true);
    expect(options.map((o) => o.id)).toEqual(['task:b', 'task:a', 'task:d', 'task:e']);
  });

  it('gives no reason to write on a day with nothing late, due or waiting', () => {
    const { section } = myWorkSection(
      {
        tasks: [work('c', { due: '2026-12-01' })],
        toSign: [],
        toAssign: [],
        toConfirm: 0,
        laterThisWeek: 1,
      },
      say(),
    );
    expect(section.matters).toBe(false);
  });
});

describe('the team', () => {
  const people = (late: number) =>
    data('team-workload', { people: 3 }, [
      row({ id: 'u1', title: 'Dev', cells: { open: 3, overdue: late } }),
      row({ id: 'u2', title: 'Divya', cells: { open: 1, overdue: 0 } }),
    ]);

  it('names who is late, and says the rest are on time', () => {
    expect(teamSection(people(1))).toMatchObject({
      lines: ['Dev: 1 late of 3 open', 'Everyone else is on time.'],
      matters: true,
    });
    expect(teamSection(people(0))).toMatchObject({
      lines: ['Everyone is on time.'],
      matters: false,
    });
  });

  it('is left out for someone with nobody below them', () => {
    expect(teamSection(data('team-workload', { people: 0 }, [])).lines).toEqual([]);
  });
});

describe('the projects', () => {
  const pipeline = data('pipeline', { projects: 3, onTrack: 2, atRisk: 0, offTrack: 1 }, [
    row({
      id: 'p6',
      title: 'SPN-26-006 · Locking plate',
      cells: {
        code: 'SPN-26-006',
        health: 'red',
        reason: 'step_overdue',
        reasonStep: '13',
        reasonDays: 6,
        launch: '2027-03-12',
      },
    }),
    row({ id: 'p4', title: 'SPN-26-004 · Cage', cells: { code: 'SPN-26-004', health: 'green' } }),
  ]);

  it('counts them, and tells only the ones that are not on track', () => {
    expect(projectsSection(pipeline, say()).section.lines).toEqual([
      '3 projects: 2 on track, 0 at risk, 1 off track',
      '🔴 *SPN-26-006* Locking plate: off track, step 13 is 6 working days late. Launch expected Fri 12 Mar 2027.',
    ]);
  });

  it('names them by code alone below `everything`', () => {
    const { section, options } = projectsSection(pipeline, say('status'));
    expect(JSON.stringify([section, options])).not.toMatch(/Locking|Cage/);
    expect(section.lines[1]).toContain('*SPN-26-006*: off track');
  });
});

describe('delays and checkpoints', () => {
  it('says what is late, by how much and with whom, and keeps typed milestones back', () => {
    const delays = data('delays-risks', {}, [
      row({
        id: 's',
        title: 'Step 13: Testing and validation',
        cells: { project: 'SPN-26-006', step: '13', daysLate: 6, owner: 'Dina' },
      }),
      row({
        id: 'm',
        title: 'Milestone: Surgeon advisory meeting',
        cells: { project: 'SPN-26-006', step: null, daysLate: 0, owner: '' },
      }),
      row({
        id: 'b',
        title: 'Step 4: Board approval',
        cells: {
          project: 'SPN-26-004',
          step: '4',
          daysLate: 1,
          owner: 'Board sign-off: Mira, Chet',
        },
      }),
    ]);
    expect(delaysSection(delays, say()).lines).toEqual([
      '🔴 SPN-26-006, step 13, Testing and validation: 6 working days late, with Dina',
      '🟠 SPN-26-006, milestone Surgeon advisory meeting: at risk',
      '🔴 SPN-26-004, step 4, Board approval: 1 working day late, waits for Mira, Chet to sign',
    ]);
    expect(delaysSection(delays, say('status')).lines[1]).toBe(
      '🟠 SPN-26-006, a milestone: at risk',
    );
  });

  it('tells the next checkpoints, and matters when one is near', () => {
    const near = data('upcoming-checkpoints', { within14Days: 1, overdue: 0 }, [
      row({
        id: 'c',
        title: 'Step 4: Board approval',
        cells: {
          project: 'SPN-26-004',
          step: '4',
          date: '2026-12-03',
          inputs: 'Ready',
          signer: 'Board',
        },
      }),
    ]);
    expect(checkpointsSection(near, say())).toEqual({
      title: 'Next checkpoints',
      lines: ['SPN-26-004, step 4, Board approval · about Thu 3 Dec · ready · Board signs'],
      matters: true,
    });
  });
});

describe('the rest', () => {
  it('leaves out a measure with nothing to measure yet', () => {
    expect(measuresSection(data('how-its-going', { myOnTime: null }, [])).lines).toEqual([]);
    expect(
      measuresSection(data('how-its-going', { myOnTime: 82, teamOnTime: 75 }, [])).lines,
    ).toEqual(['you 82% · your team 75%']);
  });

  it('says where the news is, and what it is only at `everything`', () => {
    const news = [
      { title: 'Dev finished: Rerun the FEA', code: 'SPN-26-004', stepKey: '7' },
      { title: 'Dev finished: Check the walls', code: 'SPN-26-004', stepKey: '7' },
    ];
    expect(newsSection(news, say()).lines).toHaveLength(2);
    expect(newsSection(news, say('status')).lines).toEqual(['- News on SPN-26-004, step 7']);
  });
});
