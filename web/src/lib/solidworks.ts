import {
  BRIDGE_ANSWERS,
  BRIDGE_VERSION,
  BridgeProgress,
  notDone,
  OLDEST_BRIDGE,
  waitFor,
  type BridgeAction,
  type BridgeAnswer,
  type BridgeQuestions,
} from '@coal/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { createStore } from './store';

/**
 * How COAL's page talks to the add-in when it is shown in SolidWorks' panel
 * (docs/solidworks.md#how-it-is-built). In any other browser there is no add-in: the page works,
 * and only what needs SolidWorks is missing.
 */
interface WebView {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

const webView = (): WebView | null =>
  typeof window === 'undefined'
    ? null
    : ((window as unknown as { chrome?: { webview?: WebView } }).chrome?.webview ?? null);

/** What the add-in said went wrong, in its own words: it is about SolidWorks, not COAL's records. */
export class SolidWorksError extends Error {
  constructor(
    message: string,
    /**
     * What its answer says (`notDone`), or that it gave none (`silent`). `none`: the page is in no SolidWorks.
     * `old`: this add-in can't, and a newer one can.
     */
    readonly reason: ReturnType<typeof notDone>['why'] | 'silent' | 'none' | 'old',
  ) {
    super(message);
    this.name = 'SolidWorksError';
  }
}
/** What the add-in did not do: as it answers that, or as COAL kept what it said. */
export function errorFrom(answer: { error?: unknown; reason?: unknown }): SolidWorksError {
  const { why, what } = notDone(answer);
  return new SolidWorksError(what, why);
}

/**
 * SolidWorks does one thing at a time, and refuses what is asked meanwhile. These take it a while; reading a
 * part or a sheet is done in a second or two.
 */
const LONG: readonly BridgeAction[] = ['build', 'change', 'undo', 'draw', 'collect', 'open', 'selfTest']; // prettier-ignore
/** How many of those it was asked and isn't done with. */
const atWork = createStore(0);
let done = 0;
/** How many of those it is done with: after each of them the part in front can be another one. */
export const doneSoFar = (): number => done;

/** Not from 1 again on a page that is loaded again: SolidWorks can still answer the one from before. */
let asked = Date.now();
const answers = createStore(0);
/** Which add-in is there, by the number it goes by. 0 where there is none, or none has answered yet. */
export const bridgeNow = answers.now;

/**
 * Asks the add-in one thing and waits for its answer. `onProgress`: how far it is, for what takes long;
 * an older add-in says nothing until it is done. `onLate`: is given the answer that may come after nobody
 * waited for it any more. SolidWorks was only slow then, and what it made is there.
 */
export function askSolidWorks<A extends BridgeAction>(
  action: A,
  question: BridgeQuestions[A],
  onProgress?: (at: BridgeProgress) => void,
  onLate?: (answer: Promise<BridgeAnswer<A>>) => void,
): Promise<BridgeAnswer<A>> {
  const view = webView();
  if (!view) return Promise.reject(new SolidWorksError('', 'none'));
  asked += 1;
  const id = `q${asked}`;
  const isLong = LONG.includes(action);
  return new Promise((...now) => {
    let [resolve, reject] = now;
    let isGivenUp = false;
    /** Nobody waits for it any more, for it has come or it is given up. */
    const end = () => {
      clearTimeout(timer);
      if (isLong && !isGivenUp) atWork.set(atWork.now() - 1);
    };
    const hear = ({ data }: { data: unknown }) => {
      const answer = data as Partial<Record<'id' | 'ok' | 'result' | 'error' | 'reason', unknown>>;
      if (answer?.id !== id) return;
      const progress = BridgeProgress.safeParse(answer);
      if (progress.success) {
        if (isGivenUp) return;
        // It is still there: the wait begins again.
        clearTimeout(timer);
        timer = setTimeout(giveUp, wait);
        onProgress?.(progress.data);
        return;
      }
      view.removeEventListener('message', hear);
      if (isLong) done += 1;
      end();
      if (answer.ok !== true) return reject(errorFrom(answer));
      const read = BRIDGE_ANSWERS[action].safeParse(answer.result);
      if (read.success) {
        if ('bridge' in read.data) answers.set(read.data.bridge);
        return resolve(read.data as BridgeAnswer<A>);
      }
      // An answer of another form than expected is a fault of ours. Where it is off is all that tells us which.
      const place = [action, ...(read.error.issues[0]?.path ?? [])].join(' ');
      reject(new SolidWorksError(place, 'unexpected'));
    };
    const giveUp = () => {
      end();
      isGivenUp = true;
      reject(new SolidWorksError('', 'silent'));
      onLate?.(new Promise((...later) => ([resolve, reject] = later)));
    };
    const wait = waitFor(action, answers.now());
    let timer = setTimeout(giveUp, wait);
    if (isLong) atWork.set(atWork.now() + 1);
    view.addEventListener('message', hear);
    view.postMessage({ id, do: action, ...question });
  });
}

/** Waits until a value is as it has to be. */
const until = <T>(store: ReturnType<typeof createStore<T>>, isSo: (value: T) => boolean) =>
  new Promise<void>((resolve) => {
    const look = () => {
      if (!isSo(store.now())) return;
      stop();
      resolve();
    };
    const stop = store.watch(look);
    look();
  });

/**
 * Asks what can wait its turn: SolidWorks can be at a part for minutes, and refuses all else meanwhile, or can't
 * answer at all. That is no fault, and nothing the designer would have to ask for again.
 */
export async function askInTurn<A extends BridgeAction>(
  action: A,
  question: BridgeQuestions[A],
): Promise<BridgeAnswer<A>> {
  // A page that is loaded again meanwhile has not heard from it yet (`useSolidWorks`).
  if (webView()) await until(answers, (bridge) => bridge > 0);
  for (;;) {
    await until(atWork, (n) => n === 0);
    try {
      return await askSolidWorks(action, question);
    } catch (error) {
      if (!(error instanceof SolidWorksError && error.reason === 'stopped')) throw error;
      // It is at something this page doesn't know of, such as a part from before the page was loaded again.
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  }
}

/**
 * For what is asked of SolidWorks, and for what the panel reads of a part: it is done at once, also while the browser
 * says that it is offline. By itself React Query would hold it back without a word, and do it when nobody expects it
 * any more. SolidWorks is on this computer and needs no connection; what does need one fails then, and says so.
 */
export const AT_ONCE = { networkMode: 'always' } as const;

/** Whether the page is in SolidWorks, and with which add-in. */
export function useSolidWorks() {
  const queryClient = useQueryClient();
  const place = ['solidworks'];
  const hello = useQuery({
    ...AT_ONCE,
    queryKey: place,
    queryFn: () =>
      askSolidWorks(
        'hello',
        {},
        undefined,
        (late) =>
          // It was at one long step. It is there now, and the next question would only tell so a few seconds later.
          void late.then(
            (version) => queryClient.setQueryData(place, version),
            () => undefined,
          ),
      ),
    enabled: webView() !== null,
    staleTime: Infinity,
    retry: 1,
    // It is there, and at something: a page that is loaded again meanwhile waits for it.
    refetchInterval: (query) => (query.state.status === 'error' ? 5_000 : false),
  });
  const busy = useSyncExternalStore(atWork.watch, () => atWork.now() > 0, () => false); // prettier-ignore
  const bridge = hello.data?.bridge ?? null;
  return {
    /** Null in an ordinary browser, or while nothing answered yet. */
    version: hello.data ?? null,
    /** The page is in SolidWorks, which hasn't answered yet. */
    waiting: webView() !== null && !hello.data,
    /** Too old for this page: nothing can be built until there is a newer one. */
    outdated: bridge !== null && bridge < OLDEST_BRIDGE,
    /** It works, but the newer one does more. */
    older: bridge !== null && bridge >= OLDEST_BRIDGE && bridge < BRIDGE_VERSION,
    ready: bridge !== null && bridge >= OLDEST_BRIDGE,
    /** It is at something this page asked of it: whatever else it is asked has to wait. */
    busy,
    bridge: bridge ?? 0,
    /** What the assistant may be told of it: 0 in an ordinary browser, nothing while SolidWorks hasn't answered. */
    told: webView() === null ? 0 : (bridge ?? undefined),
  };
}
