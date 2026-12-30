import { describe, expect, it } from 'vitest';
import { allPieces, givePieces } from './pieces';

/** The add-in as `Actions.Piece` and `Actions.Give` in Actions.cs: files by a key, given once. */
function addIn(piece = 786_432) {
  const files = new Map<string, Buffer>();
  const asked: string[] = [];
  return {
    files,
    asked,
    give: (key: string | null, data: string) => {
      const own = key ?? `k${files.size + 1}`;
      asked.push(`give ${own}`);
      files.set(own, Buffer.concat([files.get(own) ?? Buffer.alloc(0), Buffer.from(data, 'base64')])); // prettier-ignore
      return Promise.resolve({ key: own });
    },
    piece: (key: string) => (from: number) => {
      asked.push(`piece ${key} from ${from}`);
      const file = files.get(key)!;
      const end = from + piece >= file.length;
      return Promise.resolve({ data: file.subarray(from, from + piece).toString('base64'), end });
    },
  };
}
/** Every kind of byte, and no two pieces alike. */
const made = (length: number) => Uint8Array.from({ length }, (_, i) => (i * 31 + (i >> 9)) & 255);

describe('a file between the page and the add-in', () => {
  it.each([1, 786_432, 786_433, 2_000_000])(
    'is the same on the other side: %i bytes',
    async (n) => {
      const { files, give, piece } = addIn();
      const key = await givePieces(made(n), give);
      expect(files.get(key)!.equals(made(n))).toBe(true);
      expect(Buffer.concat(await allPieces(piece(key))).equals(made(n))).toBe(true);
    },
  );

  it('goes in pieces small enough for a message, each after the one before', async () => {
    const { asked, give, piece } = addIn(500_000);
    await allPieces(piece(await givePieces(made(1_200_000), give)));
    expect(asked).toEqual([
      'give k1',
      'give k1',
      'piece k1 from 0',
      'piece k1 from 500000',
      'piece k1 from 1000000',
    ]);
  });

  it('is empty when there is nothing in it, and never asked for without end', async () => {
    const { files, give } = addIn();
    expect(files.get(await givePieces(new Uint8Array(), give))).toHaveLength(0);
    await expect(allPieces(() => Promise.resolve({ data: '', end: false }))).rejects.toThrow();
  });
});
