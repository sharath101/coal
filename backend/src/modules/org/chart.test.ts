import { describe, expect, it } from 'vitest';
import { POSITIONS } from './catalogue';
import {
  chartBoxes,
  inLineBelow,
  isAboveOnChart,
  leadsPeople,
  managersOf,
  reportingLines,
  type ChartPerson,
} from './chart';

const at = (id: string, positionKey: string, productLineId: string | null = null): ChartPerson => ({
  id,
  positionKey,
  productLineId,
});

/** A small company: both Board members, one line with its Lead, one line without. */
const PEOPLE = [
  at('md', 'managing_director'),
  at('ceo', 'ceo'),
  at('vp', 'vp'),
  at('head', 'rd_head'),
  at('spineLead', 'rd_lead', 'spine'),
  at('spineDesigner', 'design_engineer', 'spine'),
  at('traumaDesigner', 'design_engineer', 'trauma'),
  at('dardLead', 'dard_lead'),
  at('qc', 'qc_inspector'),
  at('metallurgy', 'metallurgy_expert'),
  at('qa', 'company_qa'),
];
const lines = reportingLines(PEOPLE);
const ids = (people: ChartPerson[]) => people.map((p) => p.id);

describe('who reports to whom', () => {
  it('gives each person the people they report to: the nearest box above with anyone in it', () => {
    expect(ids(lines.managers('spineDesigner'))).toEqual(['spineLead']);
    // Trauma has no Lead, so its design engineer is the Head's.
    expect(ids(lines.managers('traumaDesigner'))).toEqual(['head']);
    expect(ids(lines.managers('qc'))).toEqual(['dardLead']);
    expect(ids(lines.managers('head'))).toEqual(['vp']);
    // The Board is one box: the MD and the CEO both.
    expect(ids(lines.managers('vp'))).toEqual(['md', 'ceo']);
    expect(lines.managers('md')).toEqual([]);
    // The departments R&D works with are on nobody's chart.
    expect(lines.managers('qa')).toEqual([]);
  });

  it('lists the people a person manages, and everyone below them', () => {
    expect(ids(lines.reports('head'))).toEqual([
      'spineLead',
      'traumaDesigner',
      'dardLead',
      'metallurgy',
    ]);
    expect(ids(lines.reports('spineLead'))).toEqual(['spineDesigner']);
    expect(ids(lines.reports('vp'))).toEqual(['head']);
    expect(ids(lines.reports('md'))).toEqual(['vp']);
    expect(ids(lines.reports('ceo'))).toEqual(['vp']);
    expect(lines.reports('qc')).toEqual([]);

    expect(ids(lines.below('dardLead'))).toEqual(['qc']);
    expect(ids(lines.below('vp'))).toEqual([
      'head',
      'spineLead',
      'spineDesigner',
      'traumaDesigner',
      'dardLead',
      'qc',
      'metallurgy',
    ]);
    // Everyone under the VP, never the other Board member or another department.
    expect(ids(lines.below('ceo'))).toEqual(['vp', ...ids(lines.below('vp'))]);
    expect(lines.below('spineDesigner')).toEqual([]);
  });

  it('gives the line of managers from one person down to another', () => {
    expect(ids(lines.chain('vp', 'spineDesigner') ?? [])).toEqual([
      'vp',
      'head',
      'spineLead',
      'spineDesigner',
    ]);
    expect(ids(lines.chain('md', 'head') ?? [])).toEqual(['md', 'vp', 'head']);
    expect(ids(lines.chain('head', 'head') ?? [])).toEqual(['head']);
    expect(lines.chain('spineLead', 'traumaDesigner')).toBeNull();
    expect(lines.chain('spineDesigner', 'spineLead')).toBeNull();
    expect(lines.chain('head', 'nobody')).toBeNull();
  });

  it('agrees with the chart on who is above whom, for everyone but the Board', () => {
    for (const above of PEOPLE) {
      for (const below of PEOPLE) {
        const inLine = ids(lines.below(above.id)).includes(below.id);
        expect(inLineBelow(above, below), `${above.id} over ${below.id}`).toBe(inLine);
        if (above.positionKey !== 'managing_director' && above.positionKey !== 'ceo') {
          expect(isAboveOnChart(above, below), `${above.id} above ${below.id}`).toBe(inLine);
        }
      }
    }
    // The Board signs above everyone, but its line is the VP's: not the other departments.
    expect(isAboveOnChart(PEOPLE[0]!, at('qa', 'company_qa'))).toBe(true);
    expect(inLineBelow(PEOPLE[0]!, at('qa', 'company_qa'))).toBe(false);
  });

  it('finds the managers among only some of the people', () => {
    expect(ids(managersOf(at('x', 'design_engineer', 'spine'), [PEOPLE[3]!]))).toEqual(['head']);
    expect(managersOf(at('x', 'design_engineer', 'spine'), [])).toEqual([]);
  });

  it('knows which boxes lead people', () => {
    const leading = POSITIONS.filter((p) => leadsPeople(p.key)).map((p) => p.key);
    expect(leading.sort()).toEqual(
      [
        'ceo',
        'dard_lead',
        'managing_director',
        'ops_manager',
        'pme_manager',
        'rd_head',
        'rd_lead',
        'vp',
      ].sort(),
    );
  });
});

describe('the whole chart, as boxes', () => {
  const positions = POSITIONS.map((p) => ({
    key: p.key,
    title: p.title,
    roleKey: p.role,
    reportsTo: p.reportsTo,
    perProductLine: p.perProductLine ?? false,
    seats: p.seats,
    selfService: p.selfService ?? true,
  }));
  const productLines = [
    { id: 'spine', name: 'Spine' },
    { id: 'trauma', name: 'Trauma' },
  ];
  const { boxes, outside } = chartBoxes(positions, productLines, [
    ...PEOPLE,
    at('admin', 'admin'),
    at('pme1', 'pme_staff'),
    at('pme2', 'pme_staff'),
  ]);
  const box = (id: string) => boxes.find((b) => b.id === id)!;
  const who = (id: string) => box(id).people.map((p) => p.person.id);

  it('draws the Board as one box at the top, each person with their own title', () => {
    expect(boxes[0]?.id).toBe('board');
    expect(box('board').parentId).toBeNull();
    expect(box('board').title).toBeNull();
    expect(box('board').people.map((p) => [p.person.id, p.title])).toEqual([
      ['md', 'Managing Director'],
      ['ceo', 'CEO'],
    ]);
    expect(box('vp').parentId).toBe('board');
    expect(box('rd_head').parentId).toBe('vp');
  });

  it("draws a box with a seat per line once for each line, with that line's people under its Lead", () => {
    expect(box('rd_lead:spine').parentId).toBe('rd_head');
    expect(box('rd_lead:trauma').parentId).toBe('rd_head');
    expect(who('rd_lead:spine')).toEqual(['spineLead']);
    expect(who('rd_lead:trauma')).toEqual([]);
    expect(box('design_engineer:spine').parentId).toBe('rd_lead:spine');
    expect(who('design_engineer:spine')).toEqual(['spineDesigner']);
    // Trauma's engineer reports to the Head while its Lead's seat is empty, but sits in its box.
    expect(box('design_engineer:trauma').parentId).toBe('rd_lead:trauma');
    expect(who('design_engineer:trauma')).toEqual(['traumaDesigner']);
  });

  it('counts the seats still open, by line, and none for a box with no limit', () => {
    expect(box('rd_lead:trauma').openSeats).toBe(1);
    expect(box('rd_lead:spine').openSeats).toBe(0);
    expect(box('design_engineer:spine').openSeats).toBe(4);
    expect(box('qc_inspector').openSeats).toBe(2);
    expect(box('pme_staff').openSeats).toBeNull();
    expect(box('board').openSeats).toBe(0);
  });

  it('counts everyone under each box', () => {
    // vp, head, spineLead, spineDesigner, traumaDesigner, dardLead, qc, metallurgy, two PME staff.
    expect(box('board').below).toBe(10);
    expect(box('rd_head').below).toBe(8);
    expect(box('rd_lead:spine').below).toBe(1);
    expect(box('rd_lead:trauma').below).toBe(1);
    expect(box('dard_lead').below).toBe(1);
    expect(box('qc_inspector').below).toBe(0);
  });

  it('puts the departments R&D works with apart, and leaves the admin out', () => {
    expect(outside.map((b) => b.id)).toEqual([
      'company_qa',
      'quality_control',
      'production',
      'marketing',
    ]);
    expect(outside[0]?.people.map((p) => p.person.id)).toEqual(['qa']);
    expect(boxes.some((b) => b.id === 'company_qa')).toBe(false);
    expect([...boxes, ...outside].some((b) => b.id === 'admin')).toBe(false);
  });
});
