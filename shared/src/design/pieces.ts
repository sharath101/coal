/**
 * How a file goes between COAL's page and the add-in (docs/designs.md#the-bridge-and-the-add-in): as
 * text, in pieces, in the messages the two pass each other. The page sends it on to COAL, or fetched
 * it from there. It reaches COAL, or it would not be on the screen; what the add-in can reach by
 * itself hangs on SolidWorks, on Windows and on the company's network.
 */

/** As many bytes as go in one message. In threes, as text stands for them: nothing is left over between two. */
const PIECE = 3 * 256 * 1024;
/** As many as can be turned into text at once. */
const AT_ONCE = 8192;

const bytesOf = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

function textOf(bytes: Uint8Array): string {
  let all = '';
  for (let i = 0; i < bytes.length; i += AT_ONCE)
    all += String.fromCharCode(...bytes.subarray(i, i + AT_ONCE));
  return btoa(all);
}

/** All of a file the add-in prepared, in the order it comes. `ask`: for its next piece, from this byte on. */
export async function allPieces(ask: (from: number) => Promise<{ data: string; end: boolean }>) {
  const pieces: ReturnType<typeof bytesOf>[] = [];
  for (let from = 0; ;) {
    const { data, end } = await ask(from);
    const piece = bytesOf(data);
    pieces.push(piece);
    from += piece.length;
    if (end) return pieces;
    // It would be asked for again and again.
    if (piece.length === 0) throw new Error('The add-in gave nothing of a file that goes on.');
  }
}

/**
 * Hands a whole file to the add-in. `give`: one more piece, to what the key stands for; none for the
 * first. The key of the file, for what is done with it next.
 */
export async function givePieces(
  bytes: Uint8Array,
  give: (key: string | null, data: string) => Promise<{ key: string }>,
): Promise<string> {
  let { key } = await give(null, textOf(bytes.subarray(0, PIECE)));
  for (let from = PIECE; from < bytes.length; from += PIECE)
    ({ key } = await give(key, textOf(bytes.subarray(from, from + PIECE))));
  return key;
}
