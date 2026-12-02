import { describe, expect, it } from 'vitest';
import {
  isPastDue,
  needsDueDate,
  needsLateReason,
  reopenNeedsDate,
  wantsProblem,
  type NewTaskShape,
} from './tasks';

const shape = (over: Partial<NewTaskShape>): NewTaskShape => ({
  wants: 'nothing',
  forSomeoneElse: true,
  hasProject: true,
  hasStep: true,
  hasDocument: false,
  ...over,
});

describe('work given at a step', () => {
  it('needs a date only when it is for someone else', () => {
    expect(needsDueDate(true)).toBe(true);
    expect(needsDueDate(false)).toBe(false);
  });

  it('asks something back only of someone else, on a project and step', () => {
    expect(wantsProblem(shape({}))).toBeNull();
    expect(wantsProblem(shape({ wants: 'document' }))).toBeNull();
    expect(wantsProblem(shape({ wants: 'entries', hasDocument: true }))).toBeNull();
    expect(wantsProblem(shape({ wants: 'document', forSomeoneElse: false }))?.path).toBe('wants');
    expect(wantsProblem(shape({ wants: 'document', hasStep: false }))?.path).toBe('stepKey');
    expect(wantsProblem(shape({ wants: 'document', hasProject: false }))?.path).toBe('stepKey');
  });

  it('names a document exactly when entries are asked for', () => {
    expect(wantsProblem(shape({ wants: 'entries' }))?.path).toBe('documentCode');
    expect(wantsProblem(shape({ wants: 'document', hasDocument: true }))?.path).toBe(
      'documentCode',
    );
    expect(wantsProblem(shape({ hasDocument: true }))?.path).toBe('documentCode');
  });

  it('is late the day after its date', () => {
    expect(isPastDue('2026-12-04', '2026-12-04')).toBe(false);
    expect(isPastDue('2026-12-04', '2026-12-05')).toBe(true);
    expect(isPastDue(null, '2026-12-05')).toBe(false);
  });

  it('asks why only for given work that is late', () => {
    expect(needsLateReason({ given: true, dueOn: '2026-12-04' }, '2026-12-07')).toBe(true);
    expect(needsLateReason({ given: true, dueOn: '2026-12-04' }, '2026-12-04')).toBe(false);
    expect(needsLateReason({ given: false, dueOn: '2026-12-04' }, '2026-12-07')).toBe(false);
  });

  it('asks for a new date on reopening once the old one has passed', () => {
    expect(reopenNeedsDate('2026-12-04', '2026-12-07')).toBe(true);
    expect(reopenNeedsDate(null, '2026-12-07')).toBe(true);
    expect(reopenNeedsDate('2026-12-10', '2026-12-07')).toBe(false);
  });
});
