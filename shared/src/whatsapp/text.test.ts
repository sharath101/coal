import { describe, expect, it } from 'vitest';
import { messageProblems, WA_TEMPLATES, type WaMessage } from './message';
import {
  answerText,
  DETAIL_LEVELS,
  lateMessage,
  newWorkMessage,
  noticeMessage,
  requestMessage,
  summaryMessage,
  TEMPLATE_WORDS,
  templateMessage,
  toAssignMessage,
  toSignMessage,
  type Candidate,
  type Saying,
  type WorkFacts,
} from './text';

const TODAY = '2026-11-27';
const say = (level: Saying['level'] = 'everything'): Saying => ({ level, today: TODAY, ask: true });

/** Words that must not leave below `everything`: typed titles, project names, what a notice says. */
const CONTENT = /FEA|walls|Interbody|cage|supplier/i;

const fea: WorkFacts = {
  id: 'task:t1',
  title: 'Rerun the FEA with 3 mm walls',
  typed: true,
  project: { code: 'SPN-26-004', name: 'Interbody cage' },
  step: { key: '7', name: 'Implant design' },
  due: '2026-12-01',
  daysLate: 0,
  by: 'Leela',
  wants: 'document',
  path: '/projects/p1?step=7',
};
const step8: WorkFacts = {
  ...fea,
  id: 'task:t2',
  title: 'Work on step 8: Instrument design',
  typed: false,
  step: { key: '8', name: 'Instrument design' },
  due: '2026-12-04',
  by: null,
  wants: 'nothing',
  path: '/projects/p1?step=8',
};
const dev: Candidate = { id: 'u1', name: 'Dev', open: 3, late: 1, dueThisWeek: 2 };
const divya: Candidate = { id: 'u2', name: 'Divya', open: 1, late: 0, dueThisWeek: 0 };

/** A message as it reads on the phone, for the tests that check its exact form. */
function read(m: WaMessage): string {
  const extra =
    m.type === 'buttons'
      ? m.buttons.map((b) => `[${b.title}]`).join(' ')
      : m.type === 'list'
        ? `[${m.button}]\n${m.rows.map((r) => `> ${r.title}${r.text ? ` | ${r.text}` : ''}`).join('\n')}`
        : m.type === 'link'
          ? `[${m.button}] -> ${m.path}`
          : m.type === 'template'
            ? `[${m.button.title}]`
            : '';
  return `${m.body}\n${extra}`.trim();
}

describe('new work', () => {
  it('says who gave it, what and by when, and that it is on my list', () => {
    expect(read(newWorkMessage([fea], say()))).toMatchInlineSnapshot(`
      "*New task from Leela*
      Rerun the FEA with 3 mm walls
      SPN-26-004 Interbody cage, step 7, Implant design · due Tue 1 Dec · hand in a document

      It is on your list now. Reply to ask about it.
      [Show details]"
    `);
  });

  it('says my part of a step opened when the route made it', () => {
    expect(read(newWorkMessage([step8], say()))).toMatchInlineSnapshot(`
      "*New work for you*
      Step 8, Instrument design
      SPN-26-004 Interbody cage · due Fri 4 Dec

      It is on your list now. Reply to ask about it.
      [Show details]"
    `);
  });

  it('is one message when one thing opened several', () => {
    const m = newWorkMessage([step8, { ...step8, id: 'task:t3', title: 'Work on step 9' }], say());
    expect(read(m)).toMatchInlineSnapshot(`
      "*2 new tasks*
      1. Step 8, Instrument design · SPN-26-004 · due Fri 4 Dec
      2. Work on step 9 · SPN-26-004 · due Fri 4 Dec

      They are on your list now.
      [Show one]
      > Step 8, Instrument… | SPN-26-004 · due Fri 4 Dec
      > Work on step 9 | SPN-26-004 · due Fri 4 Dec"
    `);
  });

  it('never offers to accept: assigned work is mine at once', () => {
    expect(JSON.stringify(newWorkMessage([fea], say()))).not.toMatch(/accept/i);
  });
});

describe('a request', () => {
  it('says what Accept does, so the tap is the yes', () => {
    expect(read(requestMessage({ ...fea, by: 'Dan' }, say()))).toMatchInlineSnapshot(`
      "*Dan asks you*
      Rerun the FEA with 3 mm walls
      SPN-26-004 Interbody cage, step 7, Implant design · by Tue 1 Dec · hand in a document

      Accept: it becomes your task, and Dan is told.
      [Accept] [Decline] [Show details]"
    `);
  });

  it('can only be opened where its words may not be shown', () => {
    expect(requestMessage(fea, say('status')).type).toBe('link');
  });
});

describe('work to give out', () => {
  it('shows each person with their load', () => {
    expect(read(toAssignMessage(step8, [dev, divya], say()))).toMatchInlineSnapshot(`
      "*Step 8, Instrument design, has nobody yet*
      SPN-26-004 Interbody cage · due Fri 4 Dec

      Dev: 3 open, 1 late, 2 due this week
      Divya: 1 open, none late

      Who should do it?
      [Dev] [Divya] [Not now]"
    `);
  });

  it('is a list from three people on, and still fits with many', () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ ...dev, id: `u${i}`, name: `Dev ${i}` }));
    const m = toAssignMessage(step8, many, say());
    expect(m.type).toBe('list');
    expect(messageProblems(m)).toEqual([]);
  });
});

describe('something to sign', () => {
  it('opens the signing screen: nothing is signed here', () => {
    const w = { ...step8, id: 'task:s1', title: 'Sign off step 7: Implant design' };
    expect(read(toSignMessage([w], say()))).toMatchInlineSnapshot(`
      "*To sign*
      Sign off step 7, Implant design
      SPN-26-004 Interbody cage · due Fri 4 Dec
      [Open and sign] -> /projects/p1?step=8"
    `);
  });

  it('offers the brief first at a checkpoint', () => {
    const m = toSignMessage([{ ...step8, briefId: 'p1:4' }], say());
    expect(m).toMatchObject({
      type: 'buttons',
      buttons: [{ id: 'brief:p1:4' }, { title: 'Open and sign' }],
    });
  });
});

describe('a summary', () => {
  const sections = [
    { title: 'Needs you', lines: ['1. Sign step 7 · due today'], matters: true },
    { title: 'Your team', lines: [], matters: false },
  ];

  it('reads as one message, and leaves out what has nothing', () => {
    const m = summaryMessage(
      [{ name: 'My day', sections }],
      [{ id: 'task:1', title: 'Sign step 7' }],
      say(),
    );
    expect(read(m)).toMatchInlineSnapshot(`
      "*My day* · Friday 27 November

      *Needs you*
      1. Sign step 7 · due today
      [Sign step 7]"
    `);
  });

  it('tells a subject once when two summaries come together', () => {
    const m = summaryMessage(
      [
        { name: 'My day', sections },
        { name: 'The week', sections },
      ],
      [],
      say(),
    );
    expect(m.body.match(/Needs you/g)).toHaveLength(1);
  });
});

describe('late work', () => {
  it('is one message however many are late', () => {
    const m = lateMessage(
      [
        { ...fea, daysLate: 2 },
        { ...step8, daysLate: 1 },
      ],
      say(),
    );
    expect(m.body).toContain('*2 things are late*');
    expect(m.body).toContain('🔴 2 working days late');
    expect(m.body).toContain('🔴 1 working day late');
  });
});

describe('what may be shown', () => {
  const everyMessage = (s: Saying): WaMessage[] => [
    newWorkMessage([fea], s),
    newWorkMessage([fea, step8], s),
    requestMessage(fea, s),
    toAssignMessage(step8, [dev, divya], s),
    toSignMessage([{ ...fea, briefId: 'p1:4' }], s),
    toSignMessage([fea, step8], s),
    lateMessage([{ ...fea, daysLate: 3 }], s),
    lateMessage([fea, step8], s),
    noticeMessage(
      {
        title: 'Dev finished: Rerun the FEA',
        body: 'The supplier sent it.',
        path: '/tasks',
        code: 'SPN-26-004',
        stepKey: '7',
      },
      s,
    ),
  ];

  it.each(DETAIL_LEVELS)('fits WhatsApp at every level: %s', (level) => {
    for (const m of everyMessage(say(level))) expect(messageProblems(m), read(m)).toEqual([]);
  });

  it('shows typed words and names only at `everything`', () => {
    expect(everyMessage(say()).some((m) => CONTENT.test(JSON.stringify(m)))).toBe(true);
    for (const level of ['nothing', 'status'] as const)
      for (const m of everyMessage(say(level)))
        expect(JSON.stringify(m), `${level}: ${read(m)}`).not.toMatch(CONTENT);
  });

  it('shows no project, step or person at `nothing`', () => {
    for (const m of everyMessage(say('nothing')))
      expect(m.body, read(m)).not.toMatch(/SPN|step|Leela|Dev/);
  });

  it('keeps the status everyone at Jayon can see', () => {
    expect(newWorkMessage([fea], say('status')).body).toContain('SPN-26-004, step 7');
  });
});

describe('the approved messages', () => {
  it.each(WA_TEMPLATES)('%s fits, and starts with no project detail', (key) => {
    const m = templateMessage(key, ['Leela', '4 things', '1']);
    expect(messageProblems(m)).toEqual([]);
    expect(m.body).not.toMatch(/\{\d\}/);
  });

  it.each(WA_TEMPLATES)('%s neither starts nor ends with a blank, which Meta refuses', (key) => {
    expect(TEMPLATE_WORDS[key].body).not.toMatch(/^\W*\{|\}\W*$/);
  });

  it('keeps its blanks short and on one line', () => {
    const m = templateMessage('news', ['A\nvery *long* name '.repeat(10)]);
    expect(messageProblems(m)).toEqual([]);
  });
});

describe("the assistant's answer", () => {
  it('drops the source tags and names what it rests on in one line', () => {
    expect(
      answerText(
        'It passed [S1], with one note [S2].',
        [
          { type: 'document', label: 'SPN-26-004-TR-01 · Test report' },
          { type: 'person', label: 'Dev' },
        ],
        say(),
      ),
    ).toBe('It passed, with one note.\n\nFrom: SPN-26-004-TR-01 · Test report');
  });

  it('names only the code below `everything`', () => {
    const out = answerText(
      'Step 7.',
      [{ type: 'project', label: 'SPN-26-004 · Interbody cage' }],
      say('status'),
    );
    expect(out).toBe('Step 7.\n\nFrom: SPN-26-004');
  });

  it('turns stray Markdown into WhatsApp’s own marks', () => {
    expect(answerText('## Status\n**Late** by 2 days', [], say())).toBe(
      '*Status*\n*Late* by 2 days',
    );
  });
});
