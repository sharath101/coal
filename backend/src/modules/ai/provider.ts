/**
 * What the gateway needs from a model provider (docs/workstation-and-ai.md#ai-providers).
 * A provider runs one turn: it shows the model the instructions, the conversation and the tools,
 * runs the tool loop, and streams the words back. Everything else (which tools exist, what they
 * may do, what is logged, what it costs) is COAL's own code, the same for every provider.
 */
export interface AiTool {
  name: string;
  description: string;
  /** JSON Schema of the input. */
  inputSchema: Record<string, unknown>;
  /** Runs the tool. Answers the model, and never throws: a refusal is an answer too. */
  run(input: unknown): Promise<ToolAnswer>;
}

/** What a tool answers: words, and from some a picture COAL made, for the model to look at with them. */
export type ToolAnswer = string | { text: string; picture: ModelImage };
export const answerText = (answer: ToolAnswer): string =>
  typeof answer === 'string' ? answer : answer.text;

/** A picture the model looks at: one the person attached to the chat, or one COAL made. */
export interface ModelImage {
  name: string;
  mediaType: string;
  data: Buffer;
}

export interface ModelTurn {
  model: string;
  system: string;
  /** Earlier messages of the chat, oldest first. */
  history: { role: 'user' | 'assistant'; text: string }[];
  /** The person's new message. */
  prompt: string;
  /**
   * Pictures attached to the chat, oldest first: the ones with this message, and recent ones from
   * earlier. Each is named in the message text that came with it (`[Attached file: …]`).
   */
  images?: ModelImage[];
  /**
   * PDFs attached to this message that the model looks at page by page, pictures and all, in a chat
   * about a design. Any other chat reads a PDF's words with a tool.
   */
  documents?: ModelImage[];
  tools: AiTool[];
  /**
   * Ask the provider to keep the tools and the instructions ready for an hour, not for minutes: for
   * a chat whose person stops to work between messages (docs/workstation-and-ai.md#what-a-reply-costs).
   */
  keepForHour?: boolean;
  /** The most model calls (one more than the tools it may use) before it must answer. */
  maxSteps: number;
  signal: AbortSignal;
  timeoutMs: number;
  onText(delta: string): void;
}

/**
 * What a turn used. `inputTokens` is everything the model read. Of those, some may have been read
 * from the provider's cache (cheaper) or written to it (a little dearer): a provider that keeps
 * none leaves both out.
 */
export interface TurnUsage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  /** Of the tokens written, those kept for an hour, which cost more to write. */
  cacheWriteHourTokens?: number;
}

export interface TurnOutcome {
  /** The model that answered, as the provider names it. */
  model: string;
  usage: TurnUsage;
  /** The time ran out before the model had finished: what it wrote until then was told through `onText`. */
  outOfTime?: true;
}

export interface AiProvider {
  readonly name: 'anthropic' | 'copilot' | 'scripted';
  run(turn: ModelTurn): Promise<TurnOutcome>;
  /**
   * One call that answers in a fixed shape, with no tools: each stage of research
   * (docs/research.md). Only some providers can: without it, there is no research here.
   */
  shaped?(ask: ShapedAsk): Promise<ShapedOutcome>;
  /**
   * Runs the web assistant on one brief: a turn with the provider's own web search and web reader,
   * and no other tools (docs/workstation-and-ai.md#looking-things-up-on-the-web). Only some
   * providers can: without it, the assistant can't look things up on the web.
   */
  lookUpWeb?(lookup: WebLookupRun): Promise<WebLookupOutcome>;
  close?(): Promise<void>;
}

export interface WebLookupRun {
  model: string;
  system: string;
  /** The brief, written out: everything the web assistant knows. */
  prompt: string;
  /** Keep the search and the reading to these websites; empty for the whole web. */
  sites: string[];
  maxSearches: number;
  maxPages: number;
  signal: AbortSignal;
  timeoutMs: number;
  /** Told as each search is sent, each page is opened and the report is begun, so the person sees it working. */
  onProgress?(
    step: { kind: 'search'; query: string } | { kind: 'read'; url: string } | { kind: 'write' },
  ): void;
}

export interface WebLookupOutcome {
  /** The web assistant's report, as it wrote it. */
  text: string;
  /** The searches sent, as they were sent. */
  searches: string[];
  /**
   * The pages the search returned or the reader opened: the only addresses a report may cite.
   * `date` is how old the page is, as the search gave it.
   */
  pages: { url: string; title: string; date: string | null; read: boolean }[];
  usage: TurnOutcome['usage'];
  /**
   * Set when the lookup broke off before the web assistant finished: the time ran out, or the
   * provider failed. What it did until then is still here, since those searches were sent and cost
   * money. `text` may stop mid-sentence: only its whole lines are used.
   */
  cutOff?: { reason: 'timeout' | 'error'; message: string };
}

export interface ShapedAsk {
  /** What the call is for, such as `judge`: for the tests and the logs. */
  name: string;
  model: string;
  system: string;
  prompt: string;
  /** JSON Schema of the answer. The caller still checks what comes back. */
  schema: Record<string, unknown>;
  /** How hard the model thinks before it answers. */
  effort: 'low' | 'medium' | 'high';
  signal: AbortSignal;
  timeoutMs: number;
}

export interface ShapedOutcome {
  model: string;
  /** What the model answered, read as JSON: undefined when it was no JSON, or was cut off. */
  value: unknown;
  usage: TurnUsage;
}

/** The provider can't be reached or refused the call. The text is safe to show. */
export class AiProviderError extends Error {
  constructor(
    message: string,
    readonly kind: 'unavailable' | 'failed' = 'failed',
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

/** The earlier conversation, as plain text, for a provider that takes one prompt. */
export function transcriptPrompt(turn: Pick<ModelTurn, 'history' | 'prompt'>): string {
  if (turn.history.length === 0) return turn.prompt;
  const lines = turn.history.map(
    (m) => `${m.role === 'user' ? 'The person' : 'You'}: ${m.text.replace(/\n{3,}/g, '\n\n')}`,
  );
  return [
    'The conversation so far:',
    '',
    ...lines,
    '',
    "The person's new message (answer this one):",
    turn.prompt,
  ].join('\n');
}
