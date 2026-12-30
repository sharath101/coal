import {
  DRAWS_FROM,
  forOlderAddIn,
  keepDrawingNotes,
  PLAIN_SHEET,
  readForDrawing,
  SAMPLE_FORM,
  SheetForm,
  SHEETS_FROM,
  type BridgeProgress,
  type Design,
  type DrawingNotes,
  type DrawingPlan,
  type DrawingTitle,
  type EndpointOutput,
} from '@coal/shared';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useMemo, useSyncExternalStore } from 'react';
import { api } from './api';
import { designKeys, folderOf, sendFile } from './designs';
import { todayIst } from './format';
import { useMe } from './queries';
import { askSolidWorks, SolidWorksError, useSolidWorks } from './solidworks';

/**
 * A part's 2D drawing on the page (docs/drawings.md#from-the-button-to-the-sheet). COAL reads the part
 * once, in the background; the drawing itself is worked out here, by the shared rules, so that a
 * tolerance or another sheet shows at once.
 */
export type PartReading = EndpointOutput<typeof readForDrawing> & {
  /** It is the part as COAL built it: an older add-in couldn't send the open one. */
  asBuilt?: true;
};
/** What is being done while a part is read: each of them can take a second or two. */
export type ReadingStep = 'part' | 'sending' | 'reading';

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
async function asBuilt(design: Design): Promise<PartReading | null> {
  const { part } = await askSolidWorks('openPart', {});
  const from = part?.builtFrom;
  if (from?.designId !== design.id) return null;
  const body = { proposal: from.proposal };
  // A proposal that only changed a part is none that COAL has as a whole.
  const reading = await api(readForDrawing, { params: { id: design.id }, body }).catch(() => null);
  return reading && { ...reading, asBuilt: true };
}

async function readOpenPart(queryClient: QueryClient, design: Design): Promise<PartReading> {
  const say = (step: ReadingStep | null) => queryClient.setQueryData(keys.step(design), step);
  const known = queryClient.getQueryData<Known>(keys.known(design));
  try {
    say('part');
    const part = await askSolidWorks('shape', known ? { known: known.stamp } : {});
    if ('same' in part) return known!.reading;
    say('sending');
    let fileId: string;
    try {
      fileId = await sendFile(part);
    } catch (error) {
      say('reading');
      const isOld = error instanceof SolidWorksError && error.reason === 'old';
      const reading = isOld ? await asBuilt(design) : null;
      if (reading) return reading;
      throw error;
    }
    say('reading');
    const reading = await api(readForDrawing, {
      params: { id: design.id },
      body: { fileId, threads: part.threads },
    });
    if (part.stamp) {
      queryClient.setQueryData<Known>(keys.known(design), { stamp: part.stamp, reading });
    }
    return reading;
  } finally {
    say(null);
  }
}

const openPart = (queryClient: QueryClient, design: Design) => ({
  queryKey: keys.reading(design, 'open'),
  queryFn: () => readOpenPart(queryClient, design),
  retry: false,
});

/** Reads the open part ahead, in the background: right after a build, the drawing is asked for next. */
export function useReadAhead(design: Design) {
  const queryClient = useQueryClient();
  const { bridge } = useSolidWorks();
  return () => {
    if (bridge >= DRAWS_FROM) void queryClient.prefetchQuery(openPart(queryClient, design));
  };
}

/**
 * What COAL knows of the part a drawing is asked for: the one open in SolidWorks, or, outside it, the
 * last one COAL built, which is read as soon as it is looked at.
 */
export function usePartReading(design: Design) {
  const queryClient = useQueryClient();
  const { bridge } = useSolidWorks();
  const isOpenPart = bridge >= DRAWS_FROM;
  const number = design.part?.number ?? 0;
  const open = useQuery({ ...openPart(queryClient, design), enabled: false });
  const built = useQuery({
    queryKey: keys.reading(design, number),
    queryFn: (): Promise<PartReading> =>
      api(readForDrawing, { params: { id: design.id }, body: { proposal: number } }),
    enabled: !isOpenPart && number > 0 && design.can.write,
    staleTime: Infinity,
    retry: false,
  });
  const step = useQuery<ReadingStep | null>({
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
    step: isOpenPart ? (step.data ?? 'part') : ('reading' as const),
    look: () => void (isOpenPart || error ? refetch() : undefined),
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
  const { form } = await askSolidWorks('sheet', { name });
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
    queryKey: keys.sheets,
    queryFn: async () => (await askSolidWorks('sheets', {})).sheets,
    enabled: hasSheets,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const names = hasSheets ? (list.data ?? []).map((s) => s.name) : ready ? [] : [SAMPLE_FORM.name];
  // Outside SolidWorks a company's sheet can't be read: the made-up one stands for it.
  const kept = design.drawing ? design.drawing.sheet : last || null;
  const wanted = picked === undefined ? kept : picked;
  const isThere = wanted !== null && names.includes(wanted);
  const name = isThere ? wanted : wanted !== null && !ready ? SAMPLE_FORM.name : null;
  const changed = list.data?.find((s) => s.name === name)?.changed ?? '';
  const read = useQuery({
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
    /** One that was chosen for this design, and is not on this computer. */
    missing: hasSheets && list.isSuccess && wanted !== null && !isThere ? wanted : null,
    busy: list.isFetching || read.isFetching,
    error: list.error ?? read.error,
    remember: (chosen: string | null) => store(LAST_SHEET, chosen ?? ''),
  };
}

// ----- What the designer says

const NOTHING: DrawingNotes = { sheet: null, title: {}, marks: [] };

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
    say: (change: Partial<DrawingNotes>) => save.mutate({ ...notes, ...change }),
  };
}

// ----- Making it in SolidWorks

/** Makes the drawing in SolidWorks. It goes on when the box is closed, and says how far it is. */
export function useMakeDrawing(design: Design, onProgress: (at: BridgeProgress) => void) {
  const { bridge } = useSolidWorks();
  return useMutation({
    mutationFn: (plan: DrawingPlan) =>
      askSolidWorks(
        'draw',
        { ...folderOf(design), plan: bridge >= SHEETS_FROM ? plan : forOlderAddIn(plan).plan },
        onProgress,
      ),
  });
}

export { PLAIN_SHEET };
