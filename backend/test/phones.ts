import type { Phone, WaMessage } from '@coal/shared';
import { and, eq } from 'drizzle-orm';
import { OutboxDispatcher } from '../src/modules/events/dispatcher';
import { SUBSCRIPTIONS } from '../src/modules/events/subscriptions';
import { madeUpPhoneOf } from '../src/modules/whatsapp/provider';
import { handlePhone } from '../src/modules/whatsapp/receive';
import { whatsappMessages } from '../src/modules/whatsapp/tables';
import { tellWhatHappened } from '../src/modules/whatsapp/tick';
import { ScriptedAi } from './fakes';
import { createTestApp } from './helpers';
import { createWorld } from './world';

/** Tuesday 24 Nov 2026, 10:00 in India: a working day, within the hours. */
export const TUESDAY = '2026-11-24T10:00:00+05:30';

/** The words on a message's buttons or rows, or on its link button. */
export const titles = (m: WaMessage | undefined): string[] =>
  m?.type === 'buttons'
    ? m.buttons.map((b) => b.title)
    : m?.type === 'list'
      ? m.rows.map((r) => r.title)
      : m?.type === 'link'
        ? [m.button]
        : m?.type === 'template'
          ? [m.button.title]
          : [];
export const bodies = (messages: WaMessage[]): string[] => messages.map((m) => m.body);

/** Jayon's made-up people, each with a made-up phone, and a clock the test moves. */
export async function createPhones(env: Record<string, string> = {}) {
  let clock = new Date(TUESDAY);
  const ai = new ScriptedAi();
  const t = await createTestApp(
    { WHATSAPP: 'made_up', WHATSAPP_DETAIL: 'everything', WHATSAPP_GATHER_MS: '0', ...env },
    { ai, now: () => new Date(clock) },
  );
  const w = await createWorld(t);
  const idOf = (who: string) => w.who[who]!.user.id;
  const phone = (who: string): Promise<Phone> => w.ok(w.call('GET', '/whatsapp/phone', who));

  /** What COAL sent a person since the last time a test looked. */
  const seen = new Set<string>();
  async function news(who: string): Promise<WaMessage[]> {
    const fresh = (await phone(who)).messages.filter(
      (m) => m.direction === 'out' && !seen.has(m.id),
    );
    for (const m of fresh) seen.add(m.id);
    return fresh.map((m) => m.message as WaMessage);
  }

  /** The answer is made in the background: this runs it here, or waits for the one already running. */
  async function settled(who: string): Promise<void> {
    const waUserId = madeUpPhoneOf(idOf(who));
    for (let i = 0; i < 600; i += 1) {
      await handlePhone(t.deps, waUserId);
      const [waiting] = await t.deps.db
        .select({ id: whatsappMessages.id })
        .from(whatsappMessages)
        .where(
          and(eq(whatsappMessages.waUserId, waUserId), eq(whatsappMessages.status, 'received')),
        )
        .limit(1);
      if (!waiting && !(await phone(who)).typing) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('The phone never settled');
  }

  /** Types on a person's phone and waits for the answer. */
  async function type(who: string, text: string, extra: object = {}): Promise<WaMessage[]> {
    await news(who);
    await w.ok(w.call('POST', '/whatsapp/phone/messages', who, { text, ...extra }));
    await settled(who);
    return news(who);
  }

  async function tap(who: string, messageId: string, buttonId: string): Promise<WaMessage[]> {
    await news(who);
    await w.ok(w.call('POST', '/whatsapp/phone/messages', who, { tap: { messageId, buttonId } }));
    await settled(who);
    return news(who);
  }

  /** Presses the button with these words on the latest message that has it. */
  async function press(who: string, title: string | RegExp): Promise<WaMessage[]> {
    for (const m of [...(await phone(who)).messages].reverse()) {
      const options =
        m.message?.type === 'buttons'
          ? m.message.buttons
          : m.message?.type === 'list'
            ? m.message.rows
            : m.message?.type === 'template'
              ? [m.message.button]
              : [];
      const option = options.find((o) =>
        typeof title === 'string' ? o.title === title : title.test(o.title),
      );
      if (option) return tap(who, m.id, option.id);
    }
    throw new Error(`No button "${String(title)}" on ${who}'s phone`);
  }

  async function link(...people: string[]): Promise<void> {
    for (const who of people) {
      const { text } = await w.ok(w.call('POST', '/whatsapp/link', who));
      await type(who, text);
      await w.ok(w.call('POST', '/whatsapp/link/confirm', who));
      await news(who);
    }
  }

  /** Delivers COAL's events, then tells what is to be told, as the worker does. */
  async function deliver(): Promise<void> {
    await new OutboxDispatcher(t.deps.db, SUBSCRIPTIONS).drain();
    await tellWhatHappened(t.deps);
  }

  return {
    t,
    w,
    ai,
    idOf,
    phone,
    news,
    type,
    tap,
    press,
    link,
    deliver,
    /** Sets the clock, in Indian time: `2026-11-24 08:30`. Only forward: a phone's chat is in the order of time. */
    at: (moment: string) => {
      clock = new Date(moment.includes('T') ? moment : `${moment.replace(' ', 'T')}:00+05:30`);
    },
    close: () => t.close(),
  };
}
export type Phones = Awaited<ReturnType<typeof createPhones>>;
