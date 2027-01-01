import { z } from 'zod';
import { boxesMeet, SheetBox, SizeMark, type DrawingSheet, type SheetFill } from './drawing';

/**
 * A company's own drawing sheet (docs/drawings.md#the-sheet): what is printed on it, as the add-in
 * reads it from the template on the designer's computer. Here COAL works out where there is room for
 * the drawing, and where each line of the title block goes. No company's sheet is written down in
 * COAL: it is read when it is needed. Places are millimetres from the sheet's lower left corner.
 */
export const SheetForm = z.object({
  /** The name of its file, without the ending. */
  name: z.string().min(1).max(120),
  width: z.number().positive(),
  height: z.number().positive(),
  /** How high the text of a size is on it. */
  text: z.number().positive(),
  lines: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])).max(3000),
  words: z
    .array(
      z.object({
        /** What SolidWorks calls the note. */
        id: z.string().max(120),
        text: z.string().max(600),
        /** The same with what it follows in place of the value: `$PRPSHEET:"Material"`. */
        linked: z.string().max(600),
        box: SheetBox,
      }),
    )
    .max(600),
});
export type SheetForm = z.infer<typeof SheetForm>;
type Word = SheetForm['words'][number];

/** What COAL can fill in. Who verified and approved a drawing is never among it. */
export const TITLE_FIELDS = [
  'number',
  'revision',
  'name',
  'group',
  'set',
  'spec',
  'material',
  'finish',
  'drawnBy',
  'drawnOn',
  'scale',
] as const;
export type TitleField = (typeof TITLE_FIELDS)[number];

/** The scale is the drawing's own: nobody types it. */
export type TypedField = Exclude<TitleField, 'scale'>;
export const TYPED_FIELDS = TITLE_FIELDS.filter((f): f is TypedField => f !== 'scale');

const Line = z.string().trim().max(120);
/** What a title block says, as far as it is known. A line that is left empty on purpose is ''. */
export const DrawingTitle = z
  .object({
    number: Line,
    revision: Line,
    name: Line,
    group: Line,
    set: Line,
    spec: Line,
    material: Line,
    finish: Line,
    drawnBy: Line,
    drawnOn: Line,
  })
  .partial();
export type DrawingTitle = z.infer<typeof DrawingTitle>;

/**
 * What a designer said for the drawing of a part (docs/drawings.md#what-the-designer-says): the sheet
 * it is on, its title block as far as it is not what COAL would write itself, how far each size may
 * be off, and which of them are critical. It is kept with the design, for the next time.
 */
export const DrawingNotes = z.object({
  /** The company's sheet, by the name of its file; null for a plain one. */
  sheet: z.string().min(1).max(120).nullable(),
  /** Nobody has chosen a sheet yet, so the null is no choice. A page from before reads past this word. */
  isSheetOpen: z.literal(true).optional(),
  title: DrawingTitle,
  marks: z.array(SizeMark).max(300),
});
export type DrawingNotes = z.infer<typeof DrawingNotes>;

/** The sheet that was chosen for a design: null for a plain one, and undefined while nobody has chosen any. */
export const sheetIn = (notes: DrawingNotes | null): string | null | undefined =>
  !notes || notes.isSheetOpen ? undefined : notes.sheet;
/** The same notes with this sheet. */
export const withSheet = (
  { isSheetOpen: _, ...notes }: DrawingNotes,
  sheet: string | null | undefined,
): DrawingNotes =>
  sheet === undefined ? { ...notes, sheet: null, isSheetOpen: true } : { ...notes, sheet };

/** What the cells of a title block are called, in the ways drawings name them. */
const LABELS: Readonly<Record<TitleField, RegExp>> = {
  number: /^(?:dwg|drawing|drg|part)\.? *(?:no|number|num)\.?$/,
  revision: /^rev(?:ision)?\.?$/,
  name: /^(?:(?:model|product|part|drawing)(?: *\/ *(?:model|product|part))? *(?:name|title)|title|name)$/,
  group: /^generic *name$/,
  set: /^(?:set|project) *name(?: *\/ *(?:set|project) *name)?$/,
  spec: /^(?:product *)?spec(?:ification)?\.?$/,
  material: /^material$/,
  finish: /^(?:surface *)?finish$/,
  drawnBy: /^(?:drawn|designed|made)(?: *by)?$/,
  drawnOn: /^(?:dt|date|dated)\.?$/,
  scale: /^(?:sheet *)?scale$/,
};
const plainly = (text: string) =>
  text
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const middleOf = ([a, b, c, d]: SheetBox) => [(a + c) / 2, (b + d) / 2] as const;
const holds = ([a, b, c, d]: SheetBox, [x, y]: readonly [number, number]) =>
  x > a && x < c && y > b && y < d;
const around = (boxes: readonly SheetBox[]): SheetBox => [
  Math.min(...boxes.map((b) => b[0])),
  Math.min(...boxes.map((b) => b[1])),
  Math.max(...boxes.map((b) => b[2])),
  Math.max(...boxes.map((b) => b[3])),
];

// ----- Where there is room

/** Straight printed lines that run along the sheet: where they stand, and from where to where they go. */
function straight(form: SheetForm, up: boolean) {
  const [along, across] = up ? [1, 0] : [0, 1];
  return form.lines.flatMap((l) => {
    const [p, q] = [
      [l[0], l[1]],
      [l[2], l[3]],
    ] as const;
    if (Math.abs(p[across]! - q[across]!) > 0.05) return [];
    const ends = [p[along]!, q[along]!].sort((a, b) => a - b) as [number, number];
    return [{ at: p[across]!, from: ends[0], to: ends[1] }];
  });
}

/** How much of the sheet the lines at one place cover together: a frame is often drawn in pieces. */
function covered(lines: { from: number; to: number }[]): number {
  let [sum, reached] = [0, -Infinity];
  for (const { from, to } of [...lines].sort((a, b) => a.from - b.from)) {
    sum += Math.max(0, to - Math.max(from, reached));
    reached = Math.max(reached, to);
  }
  return sum;
}

const MARGIN = 10;
/** The inner frame of a sheet: the long lines nearest to its middle on each side. */
export function frameOf(form: SheetForm): SheetBox {
  const side = (up: boolean): [number, number] => {
    const [wide, long] = up ? [form.width, form.height] : [form.height, form.width];
    const lines = straight(form, up);
    const places = [...new Set(lines.map((l) => Math.round(l.at * 20) / 20))].filter(
      (at) => covered(lines.filter((l) => Math.abs(l.at - at) < 0.1)) > long / 2,
    );
    const low = places.filter((at) => at < wide / 4);
    const high = places.filter((at) => at > (3 * wide) / 4);
    return [
      low.length > 0 ? Math.max(...low) : MARGIN,
      high.length > 0 ? Math.min(...high) : wide - MARGIN,
    ];
  };
  const [[left, right], [low, high]] = [side(true), side(false)];
  return [left, low, right, high];
}

/** What stands closer together than this belongs together. */
const TOGETHER = 4;
/**
 * What is printed inside the frame, in blocks: the title block, the notes, a table. A line and the
 * words beside it are one block.
 */
export function blocksOn(form: SheetForm, frame = frameOf(form)): SheetBox[] {
  const inner: SheetBox = [frame[0] + 0.5, frame[1] + 0.5, frame[2] - 0.5, frame[3] - 0.5];
  const items: SheetBox[] = [
    ...form.lines.map(([a, b, c, d]): SheetBox => [
      Math.min(a, c),
      Math.min(b, d),
      Math.max(a, c),
      Math.max(b, d),
    ]),
    ...form.words.filter((w) => plainly(w.text) !== '').map((w) => w.box),
  ]
    // The frame itself is no block, nor what stands outside it, such as its zones.
    .filter((b) => boxesMeet(inner, [b[0], b[1], b[2] + 1e-6, b[3] + 1e-6]))
    .map((b) => [
      Math.max(b[0], frame[0]),
      Math.max(b[1], frame[1]),
      Math.min(b[2], frame[2]),
      Math.min(b[3], frame[3]),
    ]);
  const blocks: SheetBox[] = [];
  for (const item of items) {
    let own = item;
    for (;;) {
      const [a, b, c, d] = own;
      const near: SheetBox = [a - TOGETHER, b - TOGETHER, c + TOGETHER, d + TOGETHER];
      const i = blocks.findIndex((x) => boxesMeet(near, x));
      if (i < 0) break;
      own = around([own, ...blocks.splice(i, 1)]);
    }
    blocks.push(own);
  }
  const [wide, high] = [frame[2] - frame[0], frame[3] - frame[1]];
  return blocks.filter(
    ([a, b, c, d]) =>
      Math.max(c - a, d - b) > 5 &&
      // A mark across the whole sheet keeps nothing clear: there would be no room left.
      (c - a) * (d - b) < wide * high * 0.5,
  );
}

// ----- Where each field goes

export interface FieldPlace {
  field: TitleField;
  into: SheetFill['into'];
  /** Where its text stands on the sheet, for COAL's own picture. */
  box: SheetBox;
  /** What stays in front of the value, where the two are one note. */
  before: string;
}

const PROPERTY = /\$PRP(SHEET|VIEW|MODEL)?:\s*"([^"]+)"/i;
/** What SolidWorks writes itself, such as the sheet's scale or the date. */
const ITS_OWN = /^SW-/i;
/** Whether a word on the sheet follows the drawing's scale by itself. */
export const followsScale = (linked: string): boolean =>
  /^SW-(?:sheet|template) ?scale/i.test(PROPERTY.exec(linked)?.[2] ?? '');

/** The cell a word stands in: up to the nearest printed line on each side of it. */
function cellOf(form: SheetForm, frame: SheetBox, word: Word): SheetBox {
  const [x, y] = middleOf(word.box);
  const own = (up: boolean, at: number, beside: number) =>
    straight(form, up)
      .filter((l) => l.from < beside + 0.1 && l.to > beside - 0.1)
      .map((l) => l.at)
      .filter((l) => Math.abs(l - at) > 0.2);
  const [across, along] = [own(true, x, y), own(false, y, x)];
  return [
    Math.max(frame[0], ...across.filter((l) => l < x)),
    Math.max(frame[1], ...along.filter((l) => l < y)),
    Math.min(frame[2], ...across.filter((l) => l > x)),
    Math.min(frame[3], ...along.filter((l) => l > y)),
  ];
}

/** Where the value of each field goes on this sheet. One it has no cell for, or fills in itself, is not in the answer. */
export function fieldsOn(form: SheetForm, frame = frameOf(form)): FieldPlace[] {
  const words = form.words.filter((w) => plainly(w.text) !== '');
  /** The field a word is the name of, and what of it is a value already. */
  const named = (w: Word) => {
    const text = plainly(w.text);
    for (const field of TITLE_FIELDS) {
      if (LABELS[field].test(text.replace(/ *:$/, ''))) return { word: w, field, joined: false };
      const [name, ...rest] = text.split(':');
      if (rest.length > 0 && LABELS[field].test(name!.trim())) {
        return { word: w, field, joined: true };
      }
    }
    return null;
  };
  const labels = words.map(named).filter((l) => l !== null);
  // A table of revisions has a “Rev.” and a “Date” of its own: the title block is where most fields are.
  const blocks = blocksOn(form, frame);
  const inside = (b: SheetBox) => labels.filter((l) => holds(b, middleOf(l.word.box)));
  const count = (b: SheetBox) => new Set(inside(b).map((l) => l.field)).size;
  const [title] = [...blocks].sort((a, b) => count(b) - count(a));
  const own = title && count(title) > 1 ? inside(title) : labels;
  const isLabel = new Set(labels.filter((l) => !l.joined).map((l) => l.word));

  const placed = TITLE_FIELDS.flatMap((field): FieldPlace[] => {
    const candidates = own.filter((l) => l.field === field);
    // The date beside who drew it, and not the ones beside who verified and approved.
    const drawn = own.find((l) => l.field === 'drawnBy');
    const home = field === 'drawnOn' && drawn ? cellOf(form, frame, drawn.word) : null;
    const label = home ? candidates.find((l) => holds(home, middleOf(l.word.box))) : candidates[0];
    if (!label) return [];
    const { word, joined } = label;
    const [a, b, c, d] = word.box;
    const high = Math.max(2, Math.min(d - b, 4));
    if (joined) {
      const before = `${word.text.split(':')[0]!.trim()}: `;
      return [{ field, into: { note: word.id }, box: word.box, before }];
    }
    const cell = cellOf(form, frame, word);
    const beside = field === 'drawnOn';
    const [x, y] = middleOf(word.box);
    /** Beside another name in the same cell, such as a date beside “Date:”. */
    const isOthers = ([vx, vy]: readonly [number, number]) =>
      own.some((l) => {
        const [lx, ly] = middleOf(l.word.box);
        return l.word !== word && holds(cell, [lx, ly]) && vx > lx && Math.abs(vy - ly) < high;
      });
    const near = words
      .filter((w) => !isLabel.has(w) && holds(cell, middleOf(w.box)))
      .map((w) => ({ w, at: middleOf(w.box) }))
      .filter(({ at }) => !isOthers(at));
    const toTheRight = near
      .filter(({ at }) => at[0] > x && Math.abs(at[1] - y) < 2 * high)
      .sort((p, q) => p.at[0] - q.at[0]);
    // A date stands to the right of its name; everything else below it, or beside it when nothing is.
    const below = near.filter(({ at }) => at[1] < y - high / 2).sort((p, q) => q.at[1] - p.at[1]);
    const values = beside || below.length === 0 ? toTheRight : below;
    const [value] = values;
    if (value) {
      const link = PROPERTY.exec(value.w.linked);
      if (link && ITS_OWN.test(link[2]!)) return [];
      const of = link?.[1] ? ('part' as const) : ('drawing' as const);
      return [
        {
          field,
          into: link ? { property: link[2]!, of } : { note: value.w.id },
          box: value.w.box,
          before: '',
        },
      ];
    }
    // Under its name; beside it in a cell of one line, as large as the name is.
    const isUnder = !beside && b - cell[1] >= high + 1;
    const at: [number, number] = isUnder
      ? [a + 1, Math.max(cell[1] + 1, cell[1] + (b - cell[1] - high) / 2)]
      : [c + 1.5, b];
    const tall = isUnder || beside ? high : Math.max(1.8, high * 0.75);
    return [
      {
        field,
        into: { at, high: tall },
        box: [at[0], at[1], Math.min(cell[2], at[0] + 40), at[1] + tall],
        before: '',
      },
    ];
  });
  return placed;
}

// ----- The sheet a drawing is made on

/** A4 lying down with nothing on it, as designers use for a quick drawing. */
export const PLAIN_SHEET: DrawingSheet = {
  width: 297,
  height: 210,
  text: 3.5,
  room: [10, 10, 287, 200],
  taken: [],
  fill: [],
};

/** Between what is printed on a sheet and the drawing. */
const CLEAR = 4;

/** A company's sheet with its title block filled in, as far as it has a place for each field. */
export function sheetFrom(form: SheetForm, title: DrawingTitle): DrawingSheet {
  const frame = frameOf(form);
  const fields = fieldsOn(form, frame);
  const scale = fields.find((f) => f.field === 'scale');
  return {
    width: form.width,
    height: form.height,
    form: form.name,
    text: form.text,
    room: [frame[0] + CLEAR, frame[1] + CLEAR, frame[2] - CLEAR, frame[3] - CLEAR],
    taken: blocksOn(form, frame),
    fill: fields.flatMap(({ field, into, before }): SheetFill[] => {
      const text = field === 'scale' ? '' : title[field]?.trim();
      return text ? [{ text: before + text, into }] : [];
    }),
    ...(scale && { scale: { text: scale.before, into: scale.into } }),
  };
}

/** The fields of a title block that have no place on this sheet that COAL can find. */
export const fieldsMissing = (form: SheetForm): TitleField[] => {
  const found = new Set(fieldsOn(form).map((f) => f.field));
  return TITLE_FIELDS.filter((f) => !found.has(f));
};

// ----- A made-up sheet, for where there is no SolidWorks to read one from

/** No company's sheet: a frame with zones and a plain title block, as many have. */
export const SAMPLE_FORM: SheetForm = (() => {
  const [width, height] = [594, 420];
  const lines: SheetForm['lines'] = [];
  const words: SheetForm['words'] = [];
  const box = (a: number, b: number, c: number, d: number) =>
    lines.push([a, b, c, b], [c, b, c, d], [c, d, a, d], [a, d, a, b]);
  const word = (text: string, x: number, y: number, high = 2.5, linked = text) =>
    words.push({
      id: `Note ${words.length + 1}`,
      text,
      linked,
      box: [x, y, x + text.length * high * 0.62, y + high],
    });
  box(5, 5, width - 5, height - 5);
  box(12, 12, width - 12, height - 12);
  for (let i = 0; i < 12; i += 1) {
    const x = 12 + ((width - 24) / 12) * i;
    for (const [low, high] of [
      [5, 12],
      [height - 12, height - 5],
    ] as const) {
      if (i > 0) lines.push([x, low, x, high]);
      word(String(12 - i), x + (width - 24) / 24, low + 2.5);
    }
  }
  // The title block: rows of cells, each a name and room for a value.
  const [left, right] = [402, width - 12];
  const rows: [number, number, [string, number][]][] = [
    [12, 24, [['SCALE', 402], ['SHEET 1 OF 1', 470], ['REV', 540]]], // prettier-ignore
    [
      24,
      40,
      [
        ['DRAWING NO', 402],
        ['PRODUCT SPEC', 500],
      ],
    ],
    [
      40,
      56,
      [
        ['PRODUCT NAME', 402],
        ['SET NAME', 500],
      ],
    ],
    [56, 72, [['MATERIAL', 402], ['FINISH', 470], ['DRAWN', 540]]], // prettier-ignore
  ];
  box(left, 12, right, 72);
  for (const [low, high, cells] of rows) {
    if (low > 12) lines.push([left, low, right, low]);
    for (const [text, x] of cells) {
      if (x > left) lines.push([x, low, x, high]);
      word(text, x + 1.5, high - 4);
    }
  }
  word('DATE:', 541.5, 57.5);
  ['NOTES', '1. Remove sharp edges', '2. All sizes in millimetres'].forEach((text, i) =>
    word(text, 16, 26 - i * 5),
  );
  return { name: 'COAL sample', width, height, text: 5, lines, words };
})();
