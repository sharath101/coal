import {
  choice,
  dateOfInstant,
  dayName,
  dayWords,
  type listUsers,
  readDay,
  type DateKey,
  type EndpointOutput,
  type WaMessage,
} from '@coal/shared';
import { reportingLinesOf } from '../users/service';
import { NEVER_MIND, type Talk } from './talk';
import { callAs, dayChoices } from './work';

/** Someone picked in the chat. */
export interface Picked {
  id: string;
  name: string;
}

/** The people someone most likely means: the ones below them on the org chart. */
export async function likelyPeople(
  talk: Talk,
): Promise<{ id: string; name: string; text: string }[]> {
  const { deps, person } = talk;
  const lines = await reportingLinesOf(deps.db, deps.config.orgId);
  const below = lines.below(person.actor.userId).slice(0, 9);
  const all = await callAs<EndpointOutput<typeof listUsers>>(deps, person, 'users.list', {
    query: { limit: 100 },
  });
  const roleOf = new Map(all.items.map((u) => [u.id, u.position.title]));
  return below.map((u) => ({ id: u.id, name: u.name, text: roleOf.get(u.id) ?? '' }));
}

/** People whose name fits what was typed: a whole first name or name first, else any part. */
export async function peopleCalled(
  talk: Talk,
  typed: string,
): Promise<(Picked & { text: string })[]> {
  const q = typed
    .replace(/^(to|give it to|ask|for)\s+/i, '')
    .replace(/[.!?,]+$/, '')
    .trim();
  if (q.length < 2 || q.length > 80) return [];
  const out = await callAs<EndpointOutput<typeof listUsers>>(talk.deps, talk.person, 'users.list', {
    query: { q, limit: 20 },
  });
  const active = out.items.filter((u) => u.status === 'active');
  const whole = active.filter(
    (u) =>
      u.name.toLowerCase() === q.toLowerCase() ||
      u.name.split(' ')[0]?.toLowerCase() === q.toLowerCase(),
  );
  return (whole.length > 0 ? whole : active).map((u) => ({
    id: u.id,
    name: u.name,
    text: u.position.title,
  }));
}

/** "Which one?", with each person's position, so two people with one name can be told apart. */
export const whichPerson = (
  question: string,
  people: (Picked & { text: string })[],
  idOf: (userId: string) => string,
  more?: { id: string; title: string },
): WaMessage =>
  choice(
    question,
    [
      ...people.map((p) => ({ id: idOf(p.id), title: p.name, text: p.text || undefined })),
      ...(more && people.length < 9 ? [more] : []),
    ],
    { listButton: 'Choose a person', ...(more && people.length >= 9 && { more }) },
  );

/** Days to pick from; any other day is typed. */
export async function whichDay(
  talk: Talk,
  question: string,
  idOf: (date: DateKey) => string,
): Promise<WaMessage> {
  const today = dateOfInstant(talk.deps.now());
  const days = await dayChoices(talk.deps);
  return choice(
    `${question}\n\nOr type a day, such as "Friday" or "4 Dec".`,
    [
      ...days.map((d) => ({
        id: idOf(d),
        title: dayName(d, today),
        ...(dayWords(d, today) !== dayName(d, today) && { text: dayWords(d, today) }),
      })),
      NEVER_MIND,
    ],
    { listButton: 'Choose a day' },
  );
}

/** A typed day that can still be met, or why not. */
export function dayFrom(talk: Talk, text: string): { day: DateKey } | { problem: string } {
  const today = dateOfInstant(talk.deps.now());
  const day = readDay(text, today);
  if (!day) {
    return { problem: 'I am not sure which day that is. Type it like "Friday" or "4 Dec".' };
  }
  if (day < today)
    return { problem: `${dayName(day, today)} has passed. Which day from today on?` };
  return { day };
}
