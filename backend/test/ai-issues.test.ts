import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CASES } from '../eval/cases';
import { DESIGN_CASES } from '../eval/design-cases';
import { QUESTIONS } from '../eval/questions';
import { RESEARCH_CASES } from '../eval/research-cases';
import { PEOPLE } from './world';

/**
 * The register of the assistant's reported issues (docs/ai-issues.md) and the questions that guard
 * them are kept in step: an issue that is fixed names a guard, every guard it names exists, and a
 * case or a question that carries an issue's number has its entry. So a fix can't lose its guard,
 * and a guard can't be removed without the register saying why.
 */
const backend = fileURLToPath(new URL('..', import.meta.url));
const register = readFileSync(`${backend}../docs/ai-issues.md`, 'utf8');

interface Entry {
  id: string;
  title: string;
  status: string;
  guards: string[];
}

/** Each `### R1 · title` section, with the cells of its table. */
const entries: Entry[] = register
  .split(/^### /m)
  .slice(1)
  .map((section) => {
    const [, id = '', title = ''] = /^(R\d+) · (.+)$/m.exec(section) ?? [];
    const cell = (name: string) =>
      new RegExp(`^\\| \\*\\*${name}\\*\\* \\| (.*) \\|$`, 'm').exec(section)?.[1] ?? '';
    return {
      id,
      title,
      status: cell('Status').trim(),
      guards: [...cell('Guarded by').matchAll(/`([^`]+)`/g)].map((m) => m[1] as string),
    };
  });

const tagged = [
  ...CASES.map((c) => ({ id: c.id, issue: c.issue, where: 'the exam' })),
  ...QUESTIONS.map((q) => ({ id: q.id, issue: q.issue, where: 'the day-to-day questions' })),
  ...DESIGN_CASES.map((c) => ({ id: c.id, issue: c.issue, where: 'the design exam' })),
  ...RESEARCH_CASES.map((c) => ({ id: c.id, issue: c.issue, where: 'the research exam' })),
];
const isTest = (guard: string) => guard.startsWith('test/');

describe('the register of reported issues', () => {
  it('numbers its entries in order, each with a title, a status and the rows that explain it', () => {
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.map((e) => e.id)).toEqual(entries.map((_, i) => `R${i + 1}`));
    for (const entry of entries) {
      expect(entry.title, entry.id).not.toBe('');
      expect(['open', 'fixed'], `${entry.id}: status`).toContain(entry.status);
    }
    // Every entry has every row of the table.
    for (const row of ['Found', 'Asked', 'What went wrong', 'Why', 'Fixed by', 'Guarded by']) {
      const rows = register.match(new RegExp(`^\\| \\*\\*${row}\\*\\* \\|`, 'gm'));
      expect(rows?.length, row).toBe(entries.length);
    }
  });

  it('names at least one guard for every issue that is fixed, and every guard exists', () => {
    for (const entry of entries) {
      if (entry.status === 'fixed') {
        expect(entry.guards.length, `${entry.id} is fixed but has no guard`).toBeGreaterThan(0);
      }
      for (const guard of entry.guards) {
        if (isTest(guard)) {
          expect(existsSync(`${backend}${guard}`), `${entry.id}: ${guard} is not a file`).toBe(
            true,
          );
        } else {
          const found = tagged.find((t) => t.id === guard);
          expect(found, `${entry.id}: no case or question is called ${guard}`).toBeDefined();
          expect(found!.issue, `${guard} should carry issue: '${entry.id}'`).toBe(entry.id);
        }
      }
    }
  });

  it('has an entry for every case and question that carries an issue’s number, and lists it there', () => {
    for (const t of tagged.filter((x) => x.issue)) {
      const entry = entries.find((e) => e.id === t.issue);
      expect(entry, `${t.id} (${t.where}) names ${t.issue}, which has no entry`).toBeDefined();
      expect(entry!.guards, `${t.issue} should list ${t.id} under Guarded by`).toContain(t.id);
    }
  });

  it('holds nothing that looks like real data: no address, and none of the made-up people either', () => {
    expect(register).not.toMatch(/https?:\/\/|\S+@\S+\.\S+/);
    for (const [name] of Object.values(PEOPLE)) expect(register).not.toContain(name);
  });
});

describe('the day-to-day questions', () => {
  it('are well formed: a person who exists, something to ask, a check that can fail, a unique id', () => {
    expect(new Set(QUESTIONS.map((q) => q.id)).size).toBe(QUESTIONS.length);
    const exam = new Set(CASES.map((c) => c.id));
    const facts = {
      projectId: '00000000-0000-7000-8000-000000000002',
      code: 'SPN-26-001',
      name: 'Quokka spine plate',
      annexId: '',
      planId: '',
      step5: { name: 'Action plan', doers: [], signer: null },
      pmeTask: 'Polish the echidna fixture',
      material: 'Ti-6Al-4V ELI',
      spineLead: 'Leela Example',
      designerId: '00000000-0000-7000-8000-000000000003',
      returnedTask: 'Send the coating thickness report',
      returnedFact: '62 micrometres',
    };
    for (const q of QUESTIONS) {
      expect(exam.has(q.id), `${q.id} is also an exam case`).toBe(false);
      expect(Object.keys(PEOPLE), q.id).toContain(q.as);
      expect(q.say(facts).length, q.id).toBeGreaterThan(0);
      expect(q.about, q.id).not.toMatch(/\.$/);
      const hard = q.checks(facts).filter((k) => !k.soft);
      expect(hard.length, `${q.id} needs a check that can fail it`).toBeGreaterThan(0);
    }
  });

  it('ask about the outside world in general words: no question names the company', () => {
    const facts = {
      projectId: '',
      code: 'CODE',
      name: 'NAME',
      annexId: '',
      planId: '',
      step5: { name: '', doers: [], signer: null },
      pmeTask: 'task',
      material: 'material',
      spineLead: '',
      designerId: '',
      returnedTask: '',
      returnedFact: '',
    };
    for (const q of QUESTIONS) expect(q.say(facts).join(' '), q.id).not.toMatch(/Jayon/i);
  });

  it('cover every kind of question, the hard ones most of all', () => {
    const count = (kind: string) => QUESTIONS.filter((q) => q.kind === kind).length;
    for (const kind of ['records', 'concept', 'web', 'deep', 'mixed', 'follow-up', 'action']) {
      expect(count(kind), kind).toBeGreaterThan(0);
    }
    expect(count('web') + count('deep')).toBeGreaterThanOrEqual(12);
  });
});
