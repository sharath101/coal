import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SAMPLE_DESIGNS, solveDesign } from '@coal/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { startKernel, volumesOf, type Made } from './planned-parts.mjs';

/**
 * The SolidWorks add-in, without SolidWorks (solidworks/README.md). Its own tests write down what
 * it would ask SolidWorks to draw for each made-up sample (`planned.json`); here COAL's CAD kernel
 * draws exactly that, and each step must do to the part what it does in COAL's own build.
 */
const file = (name: string) =>
  fileURLToPath(new URL(`../../solidworks/tests/${name}`, import.meta.url));

/** The samples as the add-in's tests read them: written again with COAL_WRITE_SAMPLES=1. */
const samples = `${JSON.stringify(
  SAMPLE_DESIGNS.map((s) => {
    const solved = solveDesign(s.recipe);
    return { key: s.key, steps: solved.ok ? solved.steps : [], volumes: s.facts.volumes };
  }),
  null,
  2,
)}\n`;

beforeAll(startKernel);

describe('the SolidWorks add-in', () => {
  it('is tested on the same samples as COAL', () => {
    if (process.env.COAL_WRITE_SAMPLES === '1') writeFileSync(file('samples.json'), samples);
    expect(readFileSync(file('samples.json'), 'utf8')).toBe(samples);
  });

  it.each(SAMPLE_DESIGNS.map((s) => [s.key, s] as const))(
    'draws the made-up %s as COAL builds it, step by step',
    (key, sample) => {
      const planned = JSON.parse(readFileSync(file('planned.json'), 'utf8')) as {
        key: string;
        made: Made[];
      }[];
      const made = planned.find((x) => x.key === key)?.made ?? [];
      // Rounding and bevelling come last in every sample, and are SolidWorks' own work.
      const drawn = sample.recipe.steps.filter((s) => s.do !== 'round' && s.do !== 'bevel');
      const volumes = volumesOf(
        drawn.map((step) => {
          const own = made.filter((m) => m.name === step.name);
          expect(own.length, step.name).toBeGreaterThan(0);
          return own;
        }),
      );
      for (const [i, step] of drawn.entries()) {
        const difference = Math.abs(volumes[i]! - sample.facts.volumes[i]!);
        expect(difference, step.name).toBeLessThan(0.05);
      }
    },
  );
});
