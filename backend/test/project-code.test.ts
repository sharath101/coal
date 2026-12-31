import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './helpers';
import { createWorld, type World } from './world';

/** The year in a project's code (docs/data-model.md): seven tests, and nothing else, noticed the first New Year. */
let t: TestApp;
let w: World;
let now = new Date('2026-12-31T18:29:00Z');

beforeAll(async () => {
  t = await createTestApp({}, { now: () => now });
  w = await createWorld(t);
});
afterAll(async () => {
  await t?.close();
});

const codeOf = async (name: string) => {
  const id = await w.go(name);
  return (await w.ok(w.call('GET', `/projects/${id}`, 'vp'))).code;
};

describe('the code of a new project', () => {
  it('has the year in India at that moment, and each year counts from 1', async () => {
    // One minute before midnight in India, where it is still the afternoon elsewhere.
    expect(await codeOf('Last of the year')).toBe('SPN-26-001');
    now = new Date('2026-12-31T18:31:00Z');
    expect(await codeOf('First of the year')).toBe('SPN-27-001');
    expect(await codeOf('Second of the year')).toBe('SPN-27-002');
  });
});
