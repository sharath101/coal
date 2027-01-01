import {
  DRAWS_FROM,
  forOlderAddIn,
  keepDrawingNotes,
  partInFront,
  PLAIN_SHEET,
  readForDrawing,
  SAMPLE_FORM,
  SheetForm,
  sheetIn,
  sheetOf,
  SHEETS_FROM,
  withSheet,
  type BridgeAnswer,
  type BridgeProgress,
  type Design,
  type DrawingNotes,
  type DrawingPlan,
  type DrawingTitle,
  type EndpointOutput,
  type MissingThread,
  type OpenPart,
} from '@coal/shared';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useMemo, useSyncExternalStore } from 'react';
import { api } from './api';
import { designKeys, folderOf, sendFile } from './designs';
import { todayIst } from './format';
import { useMe } from './queries';
import { useRemembered } from './remembered';
import { askInTurn, askSolidWorks, AT_ONCE, doneSoFar, SolidWorksError, useSolidWorks } from './solidworks'; // prettier-ignore

/**
 * A part's 2D drawing on the page (docs/drawings.md#from-the-button-to-the-sheet). COAL reads the part
 * once, in the background; the drawing itself is worked out here, by the shared rules, so that a
 * tolerance or another sheet shows at once.
 */
export type PartReading = EndpointOutput<typeof readForDrawing> & {
  /** It is the part as COAL built it: an older add-in couldn't send the open one. */
  asBuilt?: true;
  /** What a drawing calls each thread that is neither cut nor marked in the open part. */
  missing?: MissingThread[];
  /**
   * What COAL built the open part from (`partInFront`): it can be another one than the panel shows. Left out where
   * SolidWorks couldn't tell.
   */
  from?: OpenPart['builtFrom'];
};
/** What is being done while a part is read: each of them can take a second or two. */
export type ReadingStep = 'part' | 'sending' | 'reading';
/** How far a reading is, and how much SolidWorks had made when it got its part from there (`doneSoFar`). */
interface ReadingAt {
  step: ReadingStep;
  made: number;
}

const keys = {
  /** The reading of a part COAL built, or of the one open in SolidWorks. */
  reading: (design: Design, of: number | 'open') => ['drawing', design.id, of] as const,
  /** What the open part was when it was read last, so that it isn't read again for nothing. */
  known: (design: Design) => ['drawing-known', design.id] as const,
  step: (design: Design) => ['drawing-step', design.id] as const,
  sheets: ['solidworks-sheets'] as const,
};

interface Known {
  stamp: string;
  reading: PartReading;
}

/**
 * An add-in from before `FILES_FROM` can't send the open part. When COAL built it for this design it
 * has that part itself, and the drawing is worked out from there. The add-in puts every size on the open
 * part all the same, and names what it doesn't find: what the designer changed since is never drawn wrong.
 */
async function asBuilt(design: Design, number: number | null): Promise<PartReading | null> {
  if (number === null) return null;
  const body = { proposal: number };
  // A proposal that only changed a part is none that COAL has as a whole.
  const reading = await api(readForDrawing, { params: { id: design.id }, body }).catch(() => null);
  return reading && { ...reading, asBuilt: true };
}

/** Counts the readings: only the newest says how far it is. */
let newest = 0;

async function readOpenPart(queryClient: QueryClient, design: Design): Promise<PartReading> {
  const own = (newest += 1);
  let made = 0;
  // One that was dropped for a newer one still ends, and says nothing any more.
  const say = (step: ReadingStep | null) => {
    const at: ReadingAt | null = step && { step, made };
    if (own === newest) queryClient.setQueryData(keys.step(design), at);
  };
  const known = queryClient.getQueryData<Known>(keys.known(design));
  try {
    say('part');
    // What is drawn is the part in front there, whatever the panel shows: the designer is told which one that is. When
    // SolidWorks can't tell, that part is drawn all the same, and nothing is said of it.
    const front = await askInTurn('openPart', {}).then(
      ({ part }) => ({ from: part?.builtFrom ?? null }),
      () => null,
    );
    const number = front && partInFront(design, front.from).number;
    const part = await askInTurn('shape', known ? { known: known.stamp } : {});
    if ('same' in part) return known!.reading;
    made = doneSoFar();
    say('sending');
    let fileId: string;
    try {
      fileId = await sendFile(part);
    } catch (error) {
      say('reading');
      const isOld = error instanceof SolidWorksError && error.reason === 'old';
      const reading = isOld ? await asBuilt(design, number) : null;
      if (reading) return { ...reading, ...front };
      throw error;
    }
    say('reading');
    const { threads, missing } = part;
    const read = await api(readForDrawing, {
      params: { id: design.id },
      body: { fileId, threads, ...(number !== null && { builtFrom: number }) },
    });
    const reading = { ...read, missing, ...front };
    if (part.stamp && own === newest) {
      queryClient.setQueryData<Known>(keys.known(design), { stamp: part.stamp, reading });
    }
    return reading;
  } finally {
    say(null);
  }
}

/**
 * Drops the reading that is under way where it is of no use: it has its part already, and SolidWorks made something
 * since. One that still waits its turn gets the part as it is by then, and any other is the one that is wanted: each
 * costs SolidWorks a STEP file.
 */
async function dropBehind(queryClient: QueryClient, design: Design): Promise<void> {
  const at = queryClient.getQueryData<ReadingAt | null>(keys.step(design));
  const isBehind = !!at && at.step !== 'part' && at.made !== doneSoFar();
  if (isBehind) await queryClient.cancelQueries({ queryKey: keys.reading(design, 'open') });
}

const openPart = (queryClient: QueryClient, design: Design) => ({
  ...AT_ONCE,
  queryKey: keys.reading(design, 'open'),
  queryFn: () => readOpenPart(queryClient, design),
  retry: false,
  // Read again, a part that didn't change is the same reading: by that its drawing is known (`useMakeDrawing`).
  gcTime: Infinity,
});

/** Reads the open part ahead, in the background: right after a build, the drawing is asked for next. */
export function useReadAhead(design: Design) {
  const queryClient = useQueryClient();
  const { bridge } = useSolidWorks();
  return async () => {
    if (bridge < DRAWS_FROM) return;
    await dropBehind(queryClient, design);
    await queryClient.prefetchQuery(openPart(queryClient, design));
  };
}

/**
 * What COAL knows of the part a drawing is asked for: the one open in SolidWorks, or, outside it, the
 * last one COAL built, which is read as soon as it is looked at.
 */
export function usePartReading(design: Design) {
  const queryClient = useQueryClient();
  const { bridge, waiting } = useSolidWorks();
  // While SolidWorks hasn't answered yet it is the open part too: that is read when it has.
  const isOpenPart = waiting || bridge >= DRAWS_FROM;
  const number = design.part?.number ?? 0;
  const open = useQuery({ ...openPart(queryClient, design), enabled: false });
  const built = useQuery({
    ...AT_ONCE,
    queryKey: keys.reading(design, number),
    queryFn: (): Promise<PartReading> =>
      api(readForDrawing, { params: { id: design.id }, body: { proposal: number } }),
    enabled: !isOpenPart && number > 0 && design.can.write,
    staleTime: Infinity,
    retry: false,
  });
  const step = useQuery<ReadingAt | null>({
    queryKey: keys.step(design),
    queryFn: () => null,
    enabled: false,
    initialData: null,
  });
  const { data, error, isFetching, refetch } = isOpenPart ? open : built;
  return {
    /** Whether it is the part in SolidWorks, which can have changed since it was looked at. */
    isOpenPart,
    reading: isFetching ? undefined : data,
    error: isFetching ? null : error,
    busy: isFetching,
    step: isOpenPart ? (step.data?.step ?? 'part') : ('reading' as const),
    /** Looks at it anew. */
    look: async () => {
      if (isOpenPart) await dropBehind(queryClient, design);
      if (isOpenPart || error) await refetch({ cancelRefetch: false });
    },
  };
}

// ----- The sheet

/** The sheets of this computer that were read already: reading one opens it in SolidWorks for a moment. */
const STORED = 'coal.sheet.';
const LAST_SHEET = 'coal.sheet-last';
const listeners = new Set<() => void>();
function store(name: string, value: string) {
  try {
    window.localStorage.setItem(name, value);
  } catch {
    // Full, or not allowed: it is only read again the next time.
  }
  for (const heard of listeners) heard();
}
function stored(name: string): string | null {
  try {
    return window.localStorage.getItem(name);
  } catch {
    return null;
  }
}
const useStored = (name: string) =>
  useSyncExternalStore(
    (heard) => {
      listeners.add(heard);
      return () => listeners.delete(heard);
    },
    () => stored(name),
    () => null,
  );

async function readSheet(name: string, changed: string): Promise<SheetForm> {
  const place = `${STORED}${name} ${changed}`;
  const before = SheetForm.safeParse(JSON.parse(stored(place) ?? 'null'));
  if (before.success) return before.data;
  const { form } = await askInTurn('sheet', { name });
  store(place, JSON.stringify(form));
  return form;
}

/**
 * The sheet a drawing is on: a plain one, or one of the company's own, which are on the computers with
 * SolidWorks. Outside it there is a made-up one to look at. The last one that was chosen on this
 * computer comes back by itself, unless the design has its own. `picked`: what was chosen just now
 * and is not kept, outside SolidWorks.
 */
export function useSheet(design: Design, picked: string | null | undefined) {
  const { bridge, ready } = useSolidWorks();
  const hasSheets = bridge >= SHEETS_FROM;
  const last = useStored(LAST_SHEET);
  const list = useQuery({
    ...AT_ONCE,
    queryKey: keys.sheets,
    queryFn: async () => (await askInTurn('sheets', {})).sheets,
    enabled: hasSheets,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const own = list.data?.map((s) => s.name) ?? null;
  const names = hasSheets ? (own ?? []) : ready ? [] : [SAMPLE_FORM.name];
  // This computer keeps the last one by its name, and a plain one has none.
  const choices = [picked, sheetIn(design.drawing), last === null ? undefined : last || null];
  const chosen = choices.find((s) => s !== undefined);
  const sheet = sheetOf(chosen, hasSheets ? own : names);
  // Outside SolidWorks a company's sheet can't be read: the made-up one stands for it.
  const name = sheet.missing !== null && !ready ? SAMPLE_FORM.name : sheet.name;
  const changed = list.data?.find((s) => s.name === name)?.changed ?? '';
  const read = useQuery({
    ...AT_ONCE,
    queryKey: [...keys.sheets, name, changed],
    queryFn: () => readSheet(name!, changed),
    enabled: hasSheets && name !== null,
    staleTime: Infinity,
    retry: false,
  });
  const form = name === null ? null : hasSheets ? (read.data ?? null) : SAMPLE_FORM;
  return {
    /** Whether they are this computer's own, so that a choice is one for good. */
    isReal: hasSheets,
    names,
    name,
    form,
    /** What stays with the design: the one that was chosen, if any was, also where it isn't on this computer. */
    kept: sheet.kept,
    /** One that was chosen for this design, and is not on this computer. */
    missing: hasSheets ? sheet.missing : null,
    busy: list.isFetching || read.isFetching,
    error: list.error ?? read.error,
    remember: (chosen: string | null) => store(LAST_SHEET, chosen ?? ''),
  };
}

// ----- What the designer says

const NOTHING: DrawingNotes = { sheet: null, isSheetOpen: true, title: {}, marks: [] };

/** What the title block says where the designer typed nothing: what COAL knows by itself. */
export function useTitle(design: Design): { own: DrawingTitle; title: DrawingTitle } {
  const drawnBy = useMe().data?.name ?? '';
  const { name, drawing } = design;
  const { material } = design.brief;
  const today = todayIst();
  return useMemo(() => {
    const own = { name, material, drawnBy, drawnOn: today.split('-').reverse().join('-') };
    return { own, title: { ...own, ...drawing?.title } };
  }, [name, material, drawnBy, today, drawing]);
}

/** Keeps what the designer says with the design. It shows at once, and goes back if it can't be kept. */
export function useDrawingNotes(design: Design) {
  const queryClient = useQueryClient();
  const place = designKeys.one(design.id);
  const put = (drawing: DrawingNotes | null) =>
    queryClient.setQueryData<Design>(place, (now) => now && { ...now, drawing });
  const notes = design.drawing ?? NOTHING;
  const save = useMutation({
    mutationFn: (next: DrawingNotes) =>
      api(keepDrawingNotes, { params: { id: design.id }, body: next }),
    onMutate: async (next) => {
      await queryClient.cancelQueries({ queryKey: place });
      put(next);
      return { before: design.drawing };
    },
    onError: (_error, _next, context) => put(context?.before ?? null),
  });
  return {
    notes,
    error: save.error,
    /** `sheet`: the one it is on, where that is known; undefined while nobody has chosen any. */
    say: (change: Pick<Partial<DrawingNotes>, 'title' | 'marks'>, ...sheet: [(string | null)?]) =>
      save.mutate(withSheet({ ...notes, ...change }, sheet.length > 0 ? sheet[0] : sheetIn(notes))),
  };
}

// ----- Making it in SolidWorks

/** A drawing that SolidWorks is at, or was. */
interface Drawn {
  /** The part it is of. */
  of: PartReading | undefined;
  busy?: true;
  /** How far it is. */
  at?: BridgeProgress;
  /** How many sizes SolidWorks took, and what the designer should know of it. */
  done?: BridgeAnswer<'draw'>;
  error?: unknown;
}

/**
 * Makes the drawing of a part in SolidWorks. It goes on when the box is closed or another tab is looked at, and
 * what came of it is still told then, such as a size that SolidWorks refused. Another part has none yet.
 */
export function useMakeDrawing(design: Design, of: PartReading | undefined) {
  const { bridge } = useSolidWorks();
  const [drawn, remember] = useRemembered<Drawn | null>(`drawing ${design.id}`, null);
  const make = (plan: DrawingPlan) => {
    remember(() => ({ of, busy: true }));
    return askSolidWorks(
      'draw',
      { ...folderOf(design), plan: bridge >= SHEETS_FROM ? plan : forOlderAddIn(plan).plan },
      (at) => remember(() => ({ of, busy: true, at })),
    ).then(
      (done) => remember(() => ({ of, done })),
      (error: unknown) => remember(() => ({ of, error })),
    );
  };
  return { drawn: drawn?.of === of ? drawn : null, make };
}

export { PLAIN_SHEET };
