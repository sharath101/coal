import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { BRIDGE_VERSION, DesignRecipe, solveDesign, viewFrom, type Design } from '@coal/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config';
import { createProvider } from '../src/modules/ai/gateway';
import { aiLimits, aiRequests, aiToolCalls } from '../src/modules/ai/tables';
import { CadBuilder } from '../src/modules/designs/builder';
import { drawPart } from '../src/modules/designs/draw.mjs';
import { designProposals } from '../src/modules/designs/tables';
import { pdf } from '../test/fakes';
import { createTestApp, type TestApp } from '../test/helpers';
import { addAdmin, createWorld, type World } from '../test/world';
import { DESIGN_CASES, saidByCoal, strayNumbers, tooLong, type DesignCase } from './design-cases';

/**
 * The design exam, run by hand against the real model (docs/designs.md#the-design-exam):
 *
 *   pnpm eval:design
 *
 * It asks for made-up parts in words, COAL builds what the assistant proposes, and the part is
 * graded on its measured size and volume. It needs the services up and the AI set up in .env, and
 * costs about US$3. EVAL_ONLY=plate,knob for some cases; EVAL_REPEAT=3 to ask each three times.
 */
const root = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(root)) process.loadEnvFile(root);
const resultsDir = fileURLToPath(new URL('./results', import.meta.url));

const only = (process.env.EVAL_ONLY ?? '').split(',').filter(Boolean);
const repeat = Math.max(1, Number(process.env.EVAL_REPEAT ?? 1));
const cases = DESIGN_CASES.filter((c) => only.length === 0 || only.includes(c.id));
const settings = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => /^(AI_|ANTHROPIC_|COPILOT_)/.test(key)),
) as Record<string, string>;
// The questions are about the part, not the web: with it off, a run costs less and repeats better.
settings.AI_WEB = 'false';

const designs = new CadBuilder({ buildTimeoutMs: 60_000 });
let t: TestApp;
let w: World;
let project: string;
const lines: string[] = [];

beforeAll(async () => {
  const provider = createProvider(
    loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'postgres://unused', ...settings }),
  );
  if (!provider) throw new Error('The AI is not set up: set AI_PROVIDER and its key in .env.');
  t = await createTestApp(settings, { ai: provider, designs });
  await t.deps.db.delete(aiLimits);
  w = await createWorld(t);
  await addAdmin(t, w);
  project = await w.go('Made-up parts');
}, 180_000);

afterAll(async () => {
  mkdirSync(resultsDir, { recursive: true });
  writeFileSync(`${resultsDir}/design-latest.md`, `${lines.join('\n\n')}\n`);
  await t?.close();
});

/** A made-up part as a picture somebody might send: COAL's own drawing, without its directions. */
async function pictureOf({ recipe, look }: NonNullable<DesignCase['picture']>): Promise<Buffer> {
  const solved = solveDesign(DesignRecipe.parse(recipe));
  const view = viewFrom(look);
  if (!solved.ok || !view) throw new Error('The made-up part is not right.');
  const built = await designs.build(solved.steps);
  if (!built.ok) throw new Error('The made-up part could not be built.');
  const file = await new NodeIO().readBinary(built.view);
  const surface = file.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
  const list = (name: string) => surface.getAttribute(name)!.getArray()!;
  const mesh = {
    vertices: list('POSITION'),
    normals: list('NORMAL'),
    triangles: surface.getIndices()!.getArray()!,
  };
  return drawPart(mesh, view, { axes: false });
}

describe('the design exam', () => {
  // Four at a time: the model does the work, and each part is a chat and a design of its own.
  it.concurrent.each(cases.flatMap((c) => Array.from({ length: repeat }, () => c)))(
    '$id',
    async (c) => {
      const as = c.asAdmin ? 'admin' : 'designer';
      const design = await w.ok(
        c.asAdmin
          ? w.call('POST', '/designs/tests', as)
          : w.call('POST', `/projects/${project}/designs`, as, { name: `Part ${c.id}` }),
      );
      const has = c.before ?? c.built;
      if (has) {
        const body = { kind: 'part', title: 'What they have', ...has };
        const { proposal } = await w.ok(w.call('POST', `/designs/${design.id}/proposals`, as, body)); // prettier-ignore
        if (c.built) {
          const { sizeMm, volumeMm3 } = proposal.facts;
          const told = { facts: { sizeMm, volumeMm3 }, bridge: BRIDGE_VERSION };
          await w.ok(w.call('POST', `/designs/${design.id}/proposals/1/built`, as, told));
        } else {
          // As it was kept before COAL cut threads: nothing is known of them.
          const facts = sql`${designProposals.facts} - 'threads'`;
          await t.deps.db.update(designProposals).set({ facts }).where(eq(designProposals.designId, design.id)); // prettier-ignore
        }
      }
      const openPart = c.openPart && {
        ...c.openPart,
        ...(c.built && { builtFrom: { designId: design.id, proposal: 1 } }),
      };
      const context = { ...(!c.asAdmin && { projectId: project }), designId: design.id };
      const chat = await w.ok(w.call('POST', '/ai/chats', as, { context }));
      const replies: string[] = [];
      const started = Date.now();
      for (const [i, text] of c.say.entries()) {
        const fileIds: string[] = [];
        if (i === 0 && c.guide) {
          fileIds.push(await w.upload(as, 'guide.pdf', pdf(c.guide), 'outside'));
        }
        if (i === 0 && c.picture) {
          fileIds.push(await w.upload(as, 'part.png', await pictureOf(c.picture), 'outside'));
        }
        if (i === 0 && c.drawing) {
          const file = readFileSync(new URL(`./pictures/${c.drawing}`, import.meta.url));
          fileIds.push(await w.upload(as, 'drawing.png', file, 'outside'));
        }
        const body = {
          text,
          fileIds,
          bridge: c.bridge ?? BRIDGE_VERSION,
          ...(openPart && { openPart }),
        };
        const sent = await w.ok(w.call('POST', `/ai/chats/${chat.id}/messages`, as, body));
        const parts = sent.message.parts as { type: string; text?: string }[];
        replies.push(parts.map((p) => p.text ?? '').join(''));
      }
      const seconds = Math.round((Date.now() - started) / 1000);
      const after: Design = await w.ok(w.call('GET', `/designs/${design.id}`, as));
      const reply = replies.at(-1) ?? '';
      const failed = c.check({ design: after, reply, replies, outside: !!c.guide || !!c.openPart });
      failed.push(...tooLong(replies));
      const { found, proposal } = after;
      const known = [c.say, c.guide, c.openPart, found, proposal, saidByCoal(proposal, c.openPart)];
      const strays = strayNumbers(reply, known);
      if (strays.length > 0) failed.push(`numbers nobody can vouch for: ${strays.join(', ')}`);
      const requests = await t.deps.db
        .select()
        .from(aiRequests)
        .where(eq(aiRequests.chatId, chat.id));
      const cost = requests.reduce((sum, r) => sum + Number(r.costUsd), 0);
      const tools = [];
      for (const r of requests) {
        const used = await t.deps.db
          .select()
          .from(aiToolCalls)
          .where(eq(aiToolCalls.requestId, r.id));
        tools.push(...used.map((u) => u.tool));
      }
      const head = `${failed.length === 0 ? 'RIGHT' : 'WRONG'} ${c.id}: ${seconds} s, $${cost.toFixed(3)}, ${tools.join(' → ')}`;
      console.log([head, ...failed.map((f) => `   ${f}`)].join('\n'));
      lines.push(
        [
          `## ${head}`,
          ...failed.map((f) => `- ${f}`),
          ...c.say.flatMap((s, i) => [`> ${s}`, replies[i]]),
          '```json',
          JSON.stringify(
            {
              found: after.found,
              sizes: after.proposal?.sizes,
              leftOut: after.proposal?.leftOut,
              steps: after.proposal?.words,
            },
            null,
            1,
          ),
          '```',
        ].join('\n\n'),
      );
      expect(failed).toEqual([]);
    },
  );
});
