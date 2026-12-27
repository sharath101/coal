import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config';
import { AnthropicProvider } from '../src/modules/ai/anthropic';
import { createProvider } from '../src/modules/ai/gateway';
import { CopilotProvider } from '../src/modules/ai/copilot';
import { costOf } from '../src/modules/ai/pricing';
import {
  transcriptPrompt,
  type AiTool,
  type ModelTurn,
  type WebLookupRun,
} from '../src/modules/ai/provider';

const usage = (input: number, output: number) => ({
  inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: output, text: output, reasoning: 0 },
});

type Part = Record<string, unknown>;
const streamOf = (parts: Part[]) => ({
  stream: new ReadableStream({
    start(controller) {
      controller.enqueue({ type: 'stream-start', warnings: [] });
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  }),
});
/** A stream that sends these parts and then never ends, as a provider that stops answering. */
const hangingStreamOf = (parts: Part[]) => ({
  stream: new ReadableStream({
    start(controller) {
      controller.enqueue({ type: 'stream-start', warnings: [] });
      for (const part of parts) controller.enqueue(part);
    },
  }),
});
const finish = (reason: 'stop' | 'tool-calls', input: number, output: number): Part => ({
  type: 'finish',
  finishReason: { unified: reason, raw: reason },
  usage: usage(input, output),
});
const text = (id: string, words: string[]): Part[] => [
  { type: 'text-start', id },
  ...words.map((delta) => ({ type: 'text-delta', id, delta })),
  { type: 'text-end', id },
];

const lookup = (seen: unknown[]): AiTool => ({
  name: 'lookup',
  description: 'Look something up',
  inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
  run: async (input) => {
    seen.push(input);
    return 'the answer is 42';
  },
});

const webRun = (over: Partial<WebLookupRun>): WebLookupRun => ({
  model: 'claude-test',
  system: 'Search the web.',
  prompt: 'THE QUESTION\nWhat must a cervical plate pass?',
  sites: [],
  maxSearches: 5,
  maxPages: 5,
  signal: new AbortController().signal,
  timeoutMs: 10_000,
  ...over,
});

const turnOf = (over: Partial<ModelTurn>): ModelTurn => ({
  model: 'claude-test',
  system: 'Be brief.',
  history: [
    { role: 'user', text: 'Earlier question' },
    { role: 'assistant', text: 'Earlier answer' },
  ],
  prompt: 'What is the answer?',
  tools: [],
  maxSteps: 4,
  signal: new AbortController().signal,
  timeoutMs: 10_000,
  onText: () => undefined,
  ...over,
});

describe('the Anthropic provider', () => {
  it('answers in a fixed shape: the schema and the effort go out, and the JSON comes back', async () => {
    const model = new MockLanguageModelV4({
      doStream: async () =>
        streamOf([...text('a', ['{"fit":', '"answers"}']), finish('stop', 300, 40)]),
    });
    const schema = {
      type: 'object',
      properties: { fit: { type: 'string' } },
      required: ['fit'],
      additionalProperties: false,
    };
    const ask = {
      name: 'judge',
      model: 'claude-test',
      system: 'You sort papers.',
      prompt: 'A made-up paper',
      schema,
      effort: 'low' as const,
      signal: new AbortController().signal,
      timeoutMs: 10_000,
    };
    const provider = new AnthropicProvider({ model: () => model });
    expect(await provider.shaped(ask)).toMatchObject({
      value: { fit: 'answers' },
      usage: { calls: 1, inputTokens: 300, outputTokens: 40 },
    });
    const call = model.doStreamCalls[0]!;
    expect(call.responseFormat).toMatchObject({ type: 'json', schema });
    // Said outright, because the SDK guesses wrong for a model it does not know yet.
    expect(call.providerOptions?.anthropic).toMatchObject({
      effort: 'low',
      structuredOutputMode: 'outputFormat',
    });
    expect(call.maxOutputTokens).toBeGreaterThan(8000);
    expect(call.tools ?? []).toEqual([]);

    // Cut off, or no JSON at all: nothing, never a guess.
    const cut = new MockLanguageModelV4({
      doStream: async () => streamOf([...text('a', ['{"fit":"ans']), finish('stop', 1, 1)]),
    });
    const short = await new AnthropicProvider({ model: () => cut }).shaped(ask);
    expect(short.value).toBeUndefined();
  });

  it('runs the tool loop through the AI SDK, streams the words and adds up the usage', async () => {
    const seen: unknown[] = [];
    const calls: Part[][] = [
      [
        ...text('a', ['Let me ', 'check. ']),
        { type: 'tool-call', toolCallId: 'c1', toolName: 'lookup', input: '{"q":"answer"}' },
        finish('tool-calls', 100, 20),
      ],
      [...text('b', ['It is ', '42.']), finish('stop', 150, 10)],
    ];
    const model = new MockLanguageModelV4({
      doStream: async () => streamOf(calls.shift()!),
    });
    const provider = new AnthropicProvider({ model: () => model });
    const words: string[] = [];
    const outcome = await provider.run(
      turnOf({ tools: [lookup(seen)], onText: (d) => words.push(d) }),
    );

    expect(words.join('')).toBe('Let me check. It is 42.');
    expect(seen).toEqual([{ q: 'answer' }]);
    expect(outcome).toEqual({
      model: 'claude-test',
      usage: {
        calls: 2,
        inputTokens: 250,
        outputTokens: 30,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        cacheWriteHourTokens: 0,
      },
    });

    // The model was shown the instructions, the earlier conversation and the tool.
    const first = model.doStreamCalls[0]!;
    expect(JSON.stringify(first.prompt)).toContain('Be brief.');
    expect(JSON.stringify(first.prompt)).toContain('Earlier answer');
    expect(JSON.stringify(first.prompt)).toContain('What is the answer?');
    expect(first.tools).toMatchObject([{ type: 'function', name: 'lookup' }]);
    // The second call saw the tool's answer.
    expect(JSON.stringify(model.doStreamCalls[1]!.prompt)).toContain('the answer is 42');
  });

  it('shows Claude the picture a tool answered with, beside its words', async () => {
    const calls: Part[][] = [
      [
        { type: 'tool-call', toolCallId: 'c1', toolName: 'draw', input: '{}' },
        finish('tool-calls', 100, 20),
      ],
      [...text('a', ['The hole is on the wrong side.']), finish('stop', 900, 10)],
    ];
    const model = new MockLanguageModelV4({ doStream: async () => streamOf(calls.shift()!) });
    const picture = { name: 'part.png', mediaType: 'image/png', data: Buffer.from('a picture') };
    const draw: AiTool = {
      ...lookup([]),
      name: 'draw',
      run: async () => ({ text: 'Compare it.', picture }),
    };
    await new AnthropicProvider({ model: () => model }).run(turnOf({ tools: [draw] }));
    const [result] = model.doStreamCalls[1]!.prompt.at(-1)!.content as { output?: unknown }[];
    expect(result).toMatchObject({
      type: 'tool-result',
      output: {
        type: 'content',
        value: [
          { type: 'text', text: 'Compare it.' },
          { type: 'file', mediaType: 'image/png', data: { type: 'data' } },
        ],
      },
    });
  });

  it('asks Anthropic to keep the tools and the instructions ready, and counts what was read from there', async () => {
    const cached = (read: number, write: number): Part => ({
      type: 'finish',
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: {
          total: 1000,
          noCache: 1000 - read - write,
          cacheRead: read,
          cacheWrite: write,
        },
        outputTokens: { total: 10, text: 10, reasoning: 0 },
      },
    });
    const calls: Part[][] = [
      [
        { type: 'tool-call', toolCallId: 'c1', toolName: 'second', input: '{"q":"x"}' },
        { ...cached(0, 900), finishReason: { unified: 'tool-calls', raw: 'tool-calls' } },
      ],
      [...text('a', ['Done.']), cached(900, 0)],
    ];
    const model = new MockLanguageModelV4({ doStream: async () => streamOf(calls.shift()!) });
    const second: AiTool = { ...lookup([]), name: 'second' };
    const outcome = await new AnthropicProvider({ model: () => model }).run(
      turnOf({ tools: [lookup([]), second] }),
    );
    // The same 1,000 tokens twice: written to the cache on the first call, read from it on the next.
    expect(outcome.usage).toEqual({
      calls: 2,
      inputTokens: 2000,
      outputTokens: 20,
      cacheReadTokens: 900,
      cacheWriteTokens: 900,
      cacheWriteHourTokens: 0,
    });
    const first = model.doStreamCalls[0]!;
    // The marks: at the end of the instructions, and on the last tool, which go out in a fixed order.
    const minutes = { anthropic: { cacheControl: { type: 'ephemeral' } } };
    expect(first.prompt[0]).toMatchObject({ role: 'system', providerOptions: minutes });
    expect(first.tools!.map((t) => t.name)).toEqual(['lookup', 'second']);
    expect(first.tools![0]).not.toHaveProperty('providerOptions.anthropic.cacheControl');
    expect(first.tools![1]).toMatchObject({ providerOptions: minutes });
    // For the few minutes Anthropic gives unasked: only a chat that asks for an hour pays for one.
    for (const marked of [first.prompt[0], first.tools![1]]) {
      expect(marked).not.toHaveProperty('providerOptions.anthropic.cacheControl.ttl');
    }
  });

  it('keeps them for an hour when the chat asks for it, but a document only for minutes', async () => {
    const reply = async (raw?: object) => {
      const model = new MockLanguageModelV4({
        doStream: async () =>
          streamOf([
            ...text('a', ['Done.']),
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage: {
                inputTokens: { total: 1000, noCache: 100, cacheRead: 0, cacheWrite: 900 },
                outputTokens: { total: 10, text: 10, reasoning: 0 },
                ...(raw && { raw }),
              },
            },
          ]),
      });
      const guide = { name: 'guide.pdf', mediaType: 'application/pdf', data: Buffer.from('%PDF-') };
      const { usage: used } = await new AnthropicProvider({ model: () => model }).run(
        turnOf({ keepForHour: true, tools: [lookup([])], documents: [guide] }),
      );
      return { used, call: model.doStreamCalls[0]! };
    };
    const { used, call } = await reply({
      cache_creation: { ephemeral_1h_input_tokens: 700, ephemeral_5m_input_tokens: 200 },
    });
    const hour = { anthropic: { cacheControl: { type: 'ephemeral', ttl: '1h' } } };
    expect(call.prompt[0]).toMatchObject({ role: 'system', providerOptions: hour });
    expect(call.tools![0]).toMatchObject({ providerOptions: hour });
    const document = (call.prompt.at(-1)!.content as unknown as Part[])[0];
    expect(document).toMatchObject({
      type: 'file',
      providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
    });
    expect(document).not.toHaveProperty('providerOptions.anthropic.cacheControl.ttl');
    // Anthropic says how much of what it wrote is kept for the hour. When it doesn't, all of it
    // counts as the dearer kind.
    expect(used).toMatchObject({ cacheWriteTokens: 900, cacheWriteHourTokens: 700 });
    expect((await reply()).used).toMatchObject({
      cacheWriteTokens: 900,
      cacheWriteHourTokens: 900,
    });
  });

  it('stops at the step limit', async () => {
    const seen: unknown[] = [];
    const model = new MockLanguageModelV4({
      doStream: async () =>
        streamOf([
          {
            type: 'tool-call',
            toolCallId: `c${seen.length}`,
            toolName: 'lookup',
            input: '{"q":"again"}',
          },
          finish('tool-calls', 10, 5),
        ]),
    });
    const outcome = await new AnthropicProvider({ model: () => model }).run(
      turnOf({ tools: [lookup(seen)], maxSteps: 3 }),
    );
    expect(model.doStreamCalls.length).toBe(3);
    expect(outcome.usage.calls).toBe(3);
  });

  it('gives back a refusal from the model as an error, but a stop as a quiet end', async () => {
    const failing = new MockLanguageModelV4({
      doStream: async () => {
        throw new Error('403 Access restricted by network policy');
      },
    });
    await expect(new AnthropicProvider({ model: () => failing }).run(turnOf({}))).rejects.toThrow(
      /network policy/,
    );
    const controller = new AbortController();
    controller.abort();
    await expect(
      new AnthropicProvider({ model: () => failing }).run(turnOf({ signal: controller.signal })),
    ).resolves.toMatchObject({ usage: { calls: 0 } });
  });

  it('says so when the time ran out while the model was still thinking (R10)', async () => {
    // It writes a few words, and then goes on thinking for longer than it has.
    const thinking = new MockLanguageModelV4({
      doStream: async ({ abortSignal }) => ({
        stream: new ReadableStream({
          start(controller) {
            for (const part of text('t', ['I am working out the curve.'])) {
              controller.enqueue(part as never);
            }
            abortSignal?.addEventListener('abort', () => controller.error(abortSignal.reason));
          },
        }),
      }),
    });
    const provider = new AnthropicProvider({ model: () => thinking });
    const said: string[] = [];
    const outcome = await provider.run(
      turnOf({ timeoutMs: 150, onText: (delta) => said.push(delta) }),
    );
    expect(outcome.outOfTime).toBe(true);
    expect(said.join('')).toBe('I am working out the curve.');

    // The person stopping it is another thing: nothing ran out.
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);
    const stopped = await provider.run(turnOf({ signal: controller.signal }));
    expect(stopped.outOfTime).toBeUndefined();
  });

  it('runs the web assistant with only its web search and reader, keeps only the pages they returned, and goes on after a pause', async () => {
    const page = 'https://standards.example.org/plates';
    const calls: Part[][] = [
      [
        {
          type: 'tool-call',
          toolCallId: 's1',
          toolName: 'web_search',
          input: '{"query":"cervical plate fatigue test standard"}',
          providerExecuted: true,
        },
        {
          type: 'tool-result',
          toolCallId: 's1',
          toolName: 'web_search',
          result: [
            {
              type: 'web_search_result',
              url: page,
              title: 'A made-up standards page',
              pageAge: 'March 2024',
              encryptedContent: 'x',
            },
          ],
        },
        {
          type: 'finish',
          finishReason: { unified: 'stop', raw: 'pause_turn' },
          usage: usage(300, 20),
        },
      ],
      [
        {
          type: 'tool-call',
          toolCallId: 'f1',
          toolName: 'web_fetch',
          input: JSON.stringify({ url: page }),
          providerExecuted: true,
        },
        {
          type: 'tool-result',
          toolCallId: 'f1',
          toolName: 'web_fetch',
          result: {
            type: 'web_fetch_result',
            url: page,
            retrievedAt: null,
            content: {
              type: 'document',
              title: 'Plates, made up',
              source: { type: 'text', mediaType: 'text/plain', data: 'Made-up text.' },
            },
          },
        },
        ...text('t', [
          `ANSWER\nA fatigue test is needed [${page}].\n`,
          'FINDINGS\n- An invented one [https://invented.example.com/x]',
        ]),
        finish('stop', 900, 80),
      ],
    ];
    const model = new MockLanguageModelV4({ doStream: async () => streamOf(calls.shift()!) });
    const progress: unknown[] = [];
    const outcome = await new AnthropicProvider({ model: () => model }).lookUpWeb({
      model: 'claude-test',
      system: 'Search the web.',
      prompt: 'THE QUESTION\nWhat must a cervical plate pass?',
      sites: ['standards.example.org'],
      maxSearches: 5,
      maxPages: 5,
      signal: new AbortController().signal,
      timeoutMs: 10_000,
      onProgress: (step) => progress.push(step),
    });

    expect(outcome.searches).toEqual(['cervical plate fatigue test standard']);
    // Only what the tools returned: the address the model made up is not a page.
    expect(outcome.pages).toEqual([
      { url: page, title: 'Plates, made up', date: 'March 2024', read: true },
    ]);
    expect(outcome.text).toContain('A fatigue test is needed');
    expect(outcome.usage).toEqual({
      calls: 2,
      inputTokens: 1200,
      outputTokens: 100,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    // Each search and page as it happens, then once when it starts to write.
    expect(progress).toEqual([
      { kind: 'search', query: 'cervical plate fatigue test standard' },
      { kind: 'read', url: page },
      { kind: 'write' },
    ]);
    // The provider's own web tools and nothing else, kept to the websites asked for: the plain
    // search and reader, which Claude calls directly.
    expect(model.doStreamCalls[0]!.tools).toMatchObject([
      {
        type: 'provider',
        id: 'anthropic.web_search_20250305',
        args: { allowedDomains: ['standards.example.org'], maxUses: 5 },
      },
      {
        type: 'provider',
        id: 'anthropic.web_fetch_20250910',
        args: { allowedDomains: ['standards.example.org'], maxUses: 5 },
      },
    ]);
    expect(model.doStreamCalls[0]!.tools).toHaveLength(2);
    // The paused turn went on from where it stopped, with the searches it had left.
    expect(JSON.stringify(model.doStreamCalls[1]!.prompt)).toContain(
      'cervical plate fatigue test standard',
    );
    expect(model.doStreamCalls[1]!.tools).toMatchObject([
      { args: { maxUses: 4 } },
      { args: { maxUses: 5 } },
    ]);
  });

  it('starts each block of the web assistant’s words on its own line, so a heading after a search is still a heading', async () => {
    const model = new MockLanguageModelV4({
      doStream: async () =>
        streamOf([
          ...text('a', ['Results are strings; parse.']),
          {
            type: 'tool-call',
            toolCallId: 's1',
            toolName: 'web_search',
            input: '{"query":"plate standard"}',
            providerExecuted: true,
          },
          { type: 'tool-result', toolCallId: 's1', toolName: 'web_search', result: [] },
          ...text('b', ['ANSWER\nIt is so.']),
          finish('stop', 100, 10),
        ]),
    });
    const outcome = await new AnthropicProvider({ model: () => model }).lookUpWeb(webRun({}));
    expect(outcome.text).toBe('Results are strings; parse.\nANSWER\nIt is so.');
    expect(outcome.cutOff).toBeUndefined();
  });

  it('keeps what the web assistant did when its time runs out or the provider fails', async () => {
    const page = 'https://standards.example.org/plates';
    const searched: Part[] = [
      {
        type: 'tool-call',
        toolCallId: 's1',
        toolName: 'web_search',
        input: '{"query":"plate standard"}',
        providerExecuted: true,
      },
      {
        type: 'tool-result',
        toolCallId: 's1',
        toolName: 'web_search',
        result: [{ type: 'web_search_result', url: page, title: 'Made up', encryptedContent: 'x' }],
      },
    ];
    // The search comes back, then the provider never finishes: the time runs out.
    const hanging = new MockLanguageModelV4({
      doStream: async () => hangingStreamOf(searched),
    });
    const late = await new AnthropicProvider({ model: () => hanging }).lookUpWeb(
      webRun({ timeoutMs: 200 }),
    );
    expect(late).toMatchObject({
      searches: ['plate standard'],
      pages: [{ url: page, read: false }],
      cutOff: { reason: 'timeout' },
    });

    // The search comes back, then the provider fails.
    const failing = new MockLanguageModelV4({
      doStream: async () =>
        streamOf([...searched, { type: 'error', error: new Error('529 Overloaded') }]),
    });
    const broken = await new AnthropicProvider({ model: () => failing }).lookUpWeb(webRun({}));
    expect(broken).toMatchObject({
      searches: ['plate standard'],
      cutOff: { reason: 'error', message: expect.stringMatching(/Overloaded/) },
    });

    // A stop by the person is not a failure.
    const controller = new AbortController();
    controller.abort();
    const stopped = await new AnthropicProvider({ model: () => failing }).lookUpWeb(
      webRun({ signal: controller.signal }),
    );
    expect(stopped.cutOff).toBeUndefined();
  });

  it('names the key and the workspace it bills to on every call', async () => {
    const seen: { url: string; headers: Headers }[] = [];
    const provider = new AnthropicProvider({
      apiKey: 'sk-test',
      workspaceId: 'wrkspc_test',
      fetch: async (input, init) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        seen.push({ url, headers: new Headers(init?.headers) });
        return new Response(
          JSON.stringify({ type: 'error', error: { type: 'permission_error', message: 'no' } }),
          {
            status: 403,
            headers: { 'content-type': 'application/json' },
          },
        );
      },
    });
    await expect(provider.run(turnOf({ model: 'claude-sonnet-5-5' }))).rejects.toThrow();
    expect(seen[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(seen[0]!.headers.get('x-api-key')).toBe('sk-test');
    expect(seen[0]!.headers.get('anthropic-workspace-id')).toBe('wrkspc_test');
  });
});

describe('the Copilot stand-in', () => {
  it('shows the model the earlier conversation as one prompt', () => {
    expect(transcriptPrompt({ history: [], prompt: 'Hello' })).toBe('Hello');
    expect(
      transcriptPrompt({
        history: [
          { role: 'user', text: 'Question' },
          { role: 'assistant', text: 'Answer' },
        ],
        prompt: 'Next',
      }),
    ).toBe(
      "The conversation so far:\n\nThe person: Question\nYou: Answer\n\nThe person's new message (answer this one):\nNext",
    );
  });

  it('needs its token, and says so without calling anything', async () => {
    await expect(new CopilotProvider('').run(turnOf({}))).rejects.toMatchObject({
      kind: 'unavailable',
    });
  });
});

describe('settings', () => {
  const config = (env: Record<string, string>) => loadConfig({ NODE_ENV: 'test', ...env });

  it('choose the provider, and have none unless one is set up', () => {
    expect(createProvider(config({}))).toBeNull();
    expect(config({}).ai.provider).toBe('none');
    expect(config({ ANTHROPIC_API_KEY: 'k' }).ai.provider).toBe('anthropic');
    expect(createProvider(config({ ANTHROPIC_API_KEY: 'k' }))?.name).toBe('anthropic');
    expect(
      createProvider(config({ AI_PROVIDER: 'copilot', COPILOT_GITHUB_TOKEN: 't' }))?.name,
    ).toBe('copilot');
    // Chosen but not set up.
    expect(createProvider(config({ AI_PROVIDER: 'copilot' }))).toBeNull();
    expect(createProvider(config({ AI_PROVIDER: 'anthropic' }))).toBeNull();
  });

  it('give each provider its own model names, and let one purpose be overridden', () => {
    expect(config({ AI_PROVIDER: 'anthropic' }).ai.models).toEqual({
      chat: 'claude-sonnet-5-5',
      title: 'claude-haiku-5-5',
      draft_write: 'claude-sonnet-5-5',
      template: 'claude-sonnet-5-5',
      research: 'claude-sonnet-5-6',
      research_judge: 'claude-haiku-5-5',
      web: 'claude-sonnet-5-5',
      design: 'claude-sonnet-5-5',
      picture: 'claude-opus-5-5',
    });
    // Turning a sample into a template, and research, stay on the strong model when the everyday one is made cheaper.
    expect(config({ AI_PROVIDER: 'copilot', AI_MODEL_CHAT: 'claude-haiku-5.5' }).ai.models).toEqual(
      {
        chat: 'claude-haiku-5.5',
        title: 'claude-haiku-5.5',
        draft_write: 'claude-sonnet-5.5',
        template: 'claude-sonnet-5.5',
        research: 'claude-sonnet-5.5',
        research_judge: 'claude-haiku-5.5',
        web: 'claude-sonnet-5.5',
        design: 'claude-sonnet-5.5',
        picture: 'claude-opus-5.5',
      },
    );
    // The web assistant follows the research model, unless it has its own.
    expect(config({ AI_MODEL_RESEARCH: 'claude-opus-5-5' }).ai.models.web).toBe('claude-opus-5-5');
    expect(
      config({ AI_MODEL_RESEARCH: 'claude-opus-5-5', AI_MODEL_WEB: 'claude-haiku-5-5' }).ai.models
        .web,
    ).toBe('claude-haiku-5-5');
  });

  it('refuse the Copilot stand-in in production', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        S3_SECRET_ACCESS_KEY: 'real',
        CLAMAV_HOST: 'clamav',
        AI_PROVIDER: 'copilot',
      }),
    ).toThrow(/local development only/);
  });
});

describe('cost', () => {
  it('is worked out from the tokens, by the model', () => {
    // However the provider writes the name: Anthropic with hyphens, Copilot with a dot.
    expect(costOf('claude-sonnet-5.5', 1_000_000, 1_000_000)).toBe(12);
    expect(costOf('claude-sonnet-5-5', 1_000_000, 1_000_000)).toBe(12);
    expect(costOf('claude-haiku-5-5', 1_000_000, 1_000_000, { calls: 20 })).toBeCloseTo(0.6);
    expect(costOf('claude-opus-5.5', 1_000_000, 0)).toBe(4);
    // An older model of a family, or one not known, is priced as before: the budget errs on the safe side.
    expect(costOf('claude-sonnet-4-6', 1_000_000, 1_000_000)).toBe(18);
    expect(costOf('claude-haiku-4-5', 1_000_000, 1_000_000)).toBe(6);
    expect(costOf('claude-opus-4-8', 1_000_000, 0)).toBe(5);
    expect(costOf('something-new', 1000, 200)).toBe(0.006);
  });

  it('counts tokens read from the cache at a fraction, and tokens written to it a little dearer', () => {
    const million = 1_000_000;
    // Sonnet 5.5: reading from the cache costs a twentieth, writing to it a quarter more.
    expect(costOf('claude-sonnet-5-5', million, 0, { cacheReadTokens: million })).toBeCloseTo(0.1);
    expect(costOf('claude-sonnet-5-5', million, 0, { cacheWriteTokens: million })).toBeCloseTo(2.5);
    expect(
      costOf('claude-sonnet-5-5', million, 0, {
        cacheReadTokens: 400_000,
        cacheWriteTokens: 100_000,
      }),
    ).toBeCloseTo(0.5 * 2 + 0.4 * 0.1 + 0.1 * 2.5);
    // Other models read at a tenth.
    expect(costOf('claude-sonnet-4-6', million, 0, { cacheReadTokens: million })).toBeCloseTo(0.3);
    // A provider that reports more cached tokens than it read is not believed.
    expect(costOf('claude-sonnet-5-5', 1000, 0, { cacheReadTokens: 5000 })).toBeCloseTo(0.0001);
  });

  it('counts tokens kept for an hour at twice the price, and only those', () => {
    const million = 1_000_000;
    const cost = (write: number, hour: number) =>
      costOf('claude-sonnet-5-5', million, 0, {
        cacheWriteTokens: write,
        cacheWriteHourTokens: hour,
      });
    expect(cost(million, million)).toBeCloseTo(4);
    expect(cost(500_000, 400_000)).toBeCloseTo(0.5 * 2 + 0.4 * 4 + 0.1 * 2.5);
    // More kept for an hour than was written at all is not believed.
    expect(cost(500_000, million)).toBeCloseTo(0.5 * 2 + 0.5 * 4);
  });

  it('prices a long prompt on Haiku 5.5 at its higher rate', () => {
    expect(costOf('claude-haiku-5-5', 90_000, 0, { calls: 1 })).toBeCloseTo(0.009);
    expect(costOf('claude-haiku-5-5', 200_000, 0, { calls: 1 })).toBeCloseTo(0.1);
    // Two calls of 90,000 tokens each are two short prompts.
    expect(costOf('claude-haiku-5-5', 180_000, 0, { calls: 2 })).toBeCloseTo(0.018);
  });
});
