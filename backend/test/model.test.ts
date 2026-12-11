import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { MADE_UP_MODEL, OcctConverter } from '../src/modules/documents/model';

/**
 * The real STEP converter, on COAL's made-up plate (60 × 12 × 3 mm, four holes). It needs no
 * outside service, so it always runs; the other tests use the stand-in.
 */
const converter = (maxMb = 50, timeoutMs = 60_000) =>
  new OcctConverter({ maxBytes: maxMb * 1024 * 1024, timeoutMs });

describe('the STEP converter', () => {
  it('makes a view a browser can draw, and measures the model in millimetres', async () => {
    const result = await converter().fromStep(await readFile(MADE_UP_MODEL));
    if (!result.ok) throw new Error(result.detail);
    // A GLB starts with its name and version 2.
    expect(result.glb.subarray(0, 4).toString('latin1')).toBe('glTF');
    expect(result.glb.readUInt32LE(4)).toBe(2);
    expect(result.glb.readUInt32LE(8)).toBe(result.glb.byteLength);
    expect(result.facts.sizeMm.x).toBeCloseTo(60, 2);
    expect(result.facts.sizeMm.y).toBeCloseTo(12, 2);
    expect(result.facts.sizeMm.z).toBeCloseTo(3, 2);
    expect(result.facts.triangles).toBeGreaterThan(100);
  });

  it('does not start on a file over the size limit', async () => {
    const result = await converter(0.01).fromStep(await readFile(MADE_UP_MODEL));
    expect(result).toMatchObject({ ok: false, reason: 'too_large' });
  });

  it('says it failed on a file that is not a model, and on one that takes too long', async () => {
    const notAModel = await converter().fromStep(Buffer.from('made-up words, not a STEP file'));
    expect(notAModel).toMatchObject({ ok: false, reason: 'failed' });
    const tooSlow = await converter(50, 1).fromStep(await readFile(MADE_UP_MODEL));
    expect(tooSlow).toMatchObject({ ok: false, reason: 'failed' });
  });
});
