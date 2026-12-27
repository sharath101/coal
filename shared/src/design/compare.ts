import { z } from 'zod';

/** What was measured on a built part, by COAL or by SolidWorks. */
export const BuiltFacts = z.object({
  sizeMm: z.object({ x: z.number(), y: z.number(), z: z.number() }),
  volumeMm3: z.number(),
});
export type BuiltFacts = z.infer<typeof BuiltFacts>;

/**
 * What COAL measures on its own build. `volumes` is how much each step added or took away, in
 * order: the add-in holds SolidWorks to it step by step, so a cut that went the wrong way is
 * noticed, and put right, at the step where it happened.
 */
export const DesignFacts = BuiltFacts.extend({
  volumes: z.array(z.number()),
  /**
   * The middle of what each step added or took away. A row or a mirror that goes the wrong way takes
   * as much, but elsewhere. Null for a step that moves no material; left out in older proposals.
   */
  centres: z.array(z.array(z.number()).length(3).nullable()).optional(),
  triangles: z.number().int(),
});
export type DesignFacts = z.infer<typeof DesignFacts>;

/**
 * Two independent builds of the same steps must give the same part (docs/solidworks.md#the-loop).
 * ⚠ The margins: a hundredth of a millimetre on the outside, a thousandth of the volume.
 */
export const SAME_SIZE_MM = 0.01;
export const SAME_VOLUME = 0.001;

/** What differs between COAL's build and SolidWorks', in words; empty when they agree. */
export function buildDifferences(coal: BuiltFacts, solidworks: BuiltFacts): string[] {
  const out: string[] = [];
  for (const axis of ['x', 'y', 'z'] as const) {
    const [a, b] = [coal.sizeMm[axis], solidworks.sizeMm[axis]];
    if (Math.abs(a - b) > SAME_SIZE_MM) {
      out.push(
        `Along ${axis.toUpperCase()} it is ${round(b)} mm in SolidWorks and ${round(a)} mm in COAL's build.`,
      );
    }
  }
  const [a, b] = [coal.volumeMm3, solidworks.volumeMm3];
  if (Math.abs(a - b) > SAME_VOLUME * Math.max(a, b)) {
    out.push(`Its volume is ${round(b)} mm³ in SolidWorks and ${round(a)} mm³ in COAL's build.`);
  }
  return out;
}

const round = (n: number) => Math.round(n * 100) / 100;
