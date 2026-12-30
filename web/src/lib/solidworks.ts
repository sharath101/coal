import {
  BRIDGE_ANSWERS,
  BRIDGE_VERSION,
  BridgeProgress,
  OLDEST_BRIDGE,
  type BridgeAction,
  type BridgeAnswer,
  type BridgeQuestions,
} from '@coal/shared';
import { useQuery } from '@tanstack/react-query';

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
    /** `old`: this add-in can't, and a newer one can. */
    readonly reason: 'failed' | 'silent' | 'none' | 'old' = 'failed',
  ) {
    super(message);
    this.name = 'SolidWorksError';
  }
}

/** Building and exporting take SolidWorks a while; reading the open part does not. */
const WAIT_MS: Partial<Record<BridgeAction, number>> = { hello: 3_000, openPart: 10_000 };
const LONGEST_WAIT_MS = 180_000;

let asked = 0;
let answers = 0;
/** Which add-in is there, by the number it goes by. 0 where there is none, or none has answered yet. */
export const bridgeNow = (): number => answers;

/**
 * Asks the add-in one thing and waits for its answer. `onProgress`: how far it is, for what takes long;
 * an older add-in says nothing until it is done.
 */
export function askSolidWorks<A extends BridgeAction>(
  action: A,
  question: BridgeQuestions[A],
  onProgress?: (at: BridgeProgress) => void,
): Promise<BridgeAnswer<A>> {
  const view = webView();
  if (!view) return Promise.reject(new SolidWorksError('', 'none'));
  asked += 1;
  const id = `q${asked}`;
  return new Promise((resolve, reject) => {
    const end = () => {
      clearTimeout(timer);
      view.removeEventListener('message', hear);
    };
    const hear = ({ data }: { data: unknown }) => {
      const answer = data as { id?: unknown; ok?: unknown; result?: unknown; error?: unknown };
      if (answer?.id !== id) return;
      const progress = BridgeProgress.safeParse(answer);
      if (progress.success) {
        // It is still there: the wait begins again.
        clearTimeout(timer);
        timer = setTimeout(giveUp, wait);
        onProgress?.(progress.data);
        return;
      }
      end();
      if (answer.ok !== true) {
        reject(new SolidWorksError(typeof answer.error === 'string' ? answer.error : ''));
        return;
      }
      const read = BRIDGE_ANSWERS[action].safeParse(answer.result);
      if (read.success) {
        if ('bridge' in read.data) answers = read.data.bridge;
        resolve(read.data as BridgeAnswer<A>);
      } else reject(new SolidWorksError(`${action}: ${read.error.issues[0]?.message ?? ''}`));
    };
    const giveUp = () => {
      end();
      reject(new SolidWorksError('', 'silent'));
    };
    const wait = WAIT_MS[action] ?? LONGEST_WAIT_MS;
    let timer = setTimeout(giveUp, wait);
    view.addEventListener('message', hear);
    view.postMessage({ id, do: action, ...question });
  });
}

/** Whether the page is in SolidWorks, and with which add-in. */
export function useSolidWorks() {
  const hello = useQuery({
    queryKey: ['solidworks'],
    queryFn: () => askSolidWorks('hello', {}),
    enabled: webView() !== null,
    staleTime: Infinity,
    retry: 1,
  });
  const bridge = hello.data?.bridge ?? null;
  return {
    /** Null in an ordinary browser, or while nothing answered yet. */
    version: hello.data ?? null,
    /** Too old for this page: nothing can be built until there is a newer one. */
    outdated: bridge !== null && bridge < OLDEST_BRIDGE,
    /** It works, but the newer one does more. */
    older: bridge !== null && bridge >= OLDEST_BRIDGE && bridge < BRIDGE_VERSION,
    ready: bridge !== null && bridge >= OLDEST_BRIDGE,
    bridge: bridge ?? 0,
    /** What the assistant may be told of it: 0 in an ordinary browser, nothing while SolidWorks hasn't answered. */
    told: webView() === null ? 0 : (bridge ?? undefined),
  };
}
