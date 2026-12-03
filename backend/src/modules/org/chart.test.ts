import { describe, expect, it } from 'vitest';
import { POSITIONS } from './catalogue';
import {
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
