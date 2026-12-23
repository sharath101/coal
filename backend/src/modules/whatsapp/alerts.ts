import {
  ALERT_TOPICS,
  bold,
  choice,
  countOf,
  cutLines,
  dateOfInstant,
  dayName,
  deliveryOf,
  deviationHref,
  isAlwaysNow,
  lateMessage,
  lateRepeatOf,
  type listSignatureRequests,
  mayWrite,
  newWorkMessage,
  noticeMessage,
  repeatsToday,
  requestMessage,
  safe,
  stepLabel,
  timeOfInstant,
  toAssignMessage,
  toSignMessage,
  WA_LIMITS,
  workListMessage,
  type AlertTopic,
  type EndpointOutput,
  type Task,
  type WaMessage,
  type WhatsAppSettings,
  type WorkFacts,
} from '@coal/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Executor, Tx } from '../../core/db/client';
import type { AppDeps } from '../../core/deps';
import { momentsOfEvents } from '../events/service';
import { findNotifications, registerChannel, type NotificationRow } from '../notifications/service';
import { loadCalendar } from '../schedule/calendar';
import { findUsersByIds } from '../users/service';
import { linkOfUser, liveLinks, personOfLink, type LinkedPerson } from './links';
import { alertsSince, nothingToSay, queueMessage, toldBefore, type Purpose } from './messages';
import { loadWhatsAppSettings } from './settings';
import { whatsappAlerts, whatsappLinks, type MessageAbout } from './tables';
import {
  callAs,
  candidatesFor,
  delayToConfirm,
  factsOfTask,
  myWorkOf,
  placeOf,
  readTask,
  sayingOf,
} from './work';

type AlertRow = typeof whatsappAlerts.$inferSelect;

/** The first name, for a greeting. */
export const firstName = (person: LinkedPerson): string => person.user.name.split(' ')[0] ?? '';

const isAlertTopic = (topic: string): topic is AlertTopic =>
  (ALERT_TOPICS as readonly string[]).includes(topic);

/**
 * COAL told someone something: sorted for WhatsApp, for the people who linked a phone, in the
 * transaction that told them (docs/whatsapp-messages.md#alerts-and-summaries). What stays in the
 * bell leaves no trace here.
 */
export async function onNotified(tx: Tx, orgId: string, rows: NotificationRow[]): Promise<void> {
  const told = rows.filter((r) => isAlertTopic(r.topic));
  if (told.length === 0) return;
  const links = await tx
    .select()
    .from(whatsappLinks)
    .where(
      and(
        eq(whatsappLinks.orgId, orgId),
        inArray(whatsappLinks.userId, [...new Set(told.map((r) => r.userId))]),
      ),
    );
  const linkOf = new Map(links.filter((l) => !l.endedAt).map((l) => [l.userId, l]));
  if (linkOf.size === 0) return;
  const eventOf = (r: NotificationRow) => /^event:([^:]+)/.exec(r.dedupeKey ?? '')?.[1];
  const [{ settings }, users, moments] = await Promise.all([
    loadWhatsAppSettings(tx, orgId),
    findUsersByIds(tx, orgId, [...linkOf.keys()]),
    momentsOfEvents(
      tx,
      orgId,
      told.flatMap((r) => eventOf(r) ?? []),
    ),
  ]);
  const roleOf = new Map(users.map((u) => [u.id, u.roleKey]));
  const today = dateOfInstant(new Date());
  const values = told.flatMap((r) => {
    const link = linkOf.get(r.userId);
    const role = roleOf.get(r.userId);
    const topic = r.topic as AlertTopic;
    if (!link || !role) return [];
    if (link.pausedUntil && link.pausedUntil > today) return [];
    // Late work has a rhythm of its own (`tellLate`), and a summary lists what is due by itself.
    if (topic === 'late') return [];
    let delivery = deliveryOf(settings, topic, role);
    if (link.choice === 'fewer' && !isAlwaysNow(topic) && delivery === 'now') delivery = 'summary';
    if (delivery === 'bell' || (topic === 'due' && delivery === 'summary')) return [];
    // One thing that happened is one message: two steps that opened together are told together.
    const moment = moments.get(eventOf(r) ?? '');
    return [
      {
        orgId,
        userId: r.userId,
        notificationId: r.id,
        topic,
        together: moment ? `${topic}:${moment.toISOString()}` : r.id,
        delivery,
        createdAt: new Date(),
      },
    ];
  });
  if (values.length > 0) await tx.insert(whatsappAlerts).values(values).onConflictDoNothing();
}
registerChannel(onNotified);

interface Built {
  message: WaMessage;
  about: MessageAbout;
}

const mineNow = (task: Task, person: LinkedPerson) =>
  task.assignee?.id === person.actor.userId && ['open', 'waiting'].includes(task.status);

/**
 * The message for something that happened, as things stand now, or null when there is nothing left
 * to say: the work was done, given away or signed on the website meanwhile.
 */
export async function buildAlert(
  deps: AppDeps,
  person: LinkedPerson,
  topic: AlertTopic,
  rows: NotificationRow[],
  /** The code of the project each is about, by the notification's id. */
  codes: ReadonlyMap<string, string>,
): Promise<Built | null> {
  const s = sayingOf(deps);
  const [first] = rows;
  if (!first) return null;
  const place = { projectId: first.projectId, stepKey: first.stepKey };
  const name = firstName(person);
  const knock = (
    template: NonNullable<MessageAbout['knock']>['template'],
    ...params: string[]
  ) => ({
    knock: { template, params: [name, ...params] },
  });
  const tasks = (
    await Promise.all(
      [...new Set(rows.flatMap((r) => r.about.taskId ?? []))].map((id) =>
        readTask(deps, person, id),
      ),
    )
  ).filter((t): t is Task => t !== null);

  if (topic === 'new_work') {
    const mine = tasks.filter((t) => mineNow(t, person));
    if (mine.length > 0) {
      const facts = await Promise.all(mine.map((t) => factsOfTask(deps, t)));
      const due = facts[0]?.due;
      return {
        message: newWorkMessage(facts, s),
        about: {
          ...place,
          ...(mine.length === 1 && { taskId: mine[0]!.id }),
          ...knock('new_work', due ? dayName(due, s.today) : 'on a date to be set'),
        },
      };
    }
    // Work in the queue of a role with no lead: anyone of the role may take it, on the website.
    const queued = tasks.some((t) => !t.assignee && t.queueRole?.key === person.actor.roleKey);
    return queued ? { message: notice(first), about: { ...place, ...knock('news') } } : null;
  }

  if (topic === 'request') {
    const asked = tasks.find((t) => t.request?.state === 'pending' && mineNow(t, person));
    if (!asked) return null;
    const facts = await factsOfTask(deps, asked);
    return {
      message: requestMessage(facts, s),
      about: {
        ...place,
        taskId: asked.id,
        ...knock('request', facts.due ? dayName(facts.due, s.today) : 'a date to be set'),
      },
    };
  }

  if (topic === 'to_assign') {
    const waiting = tasks.filter((t) => !t.assignee && t.status === 'open');
    if (waiting.length === 0) return null;
    const about = {
      ...place,
      ...(waiting.length === 1 && { taskId: waiting[0]!.id }),
      ...knock('to_assign', countOf(waiting.length, 'piece of work waits', 'pieces of work wait')),
    };
    const facts = await Promise.all(waiting.map((t) => factsOfTask(deps, t)));
    const message =
      waiting.length === 1 || s.level === 'nothing'
        ? toAssignMessage(facts[0]!, await candidatesFor(deps, person, waiting[0]!.id), s)
        : workListMessage(`${waiting.length} pieces of work have nobody yet`, facts, s);
    return { message, about };
  }

  if (topic === 'to_sign') {
    const items = await toSignOf(deps, person, rows);
    if (items.length === 0) return null;
    return {
      message: toSignMessage(items, s, { remindedBy: first.about.remindedBy ?? null }),
      about: {
        ...place,
        ...knock('to_sign', countOf(items.length, 'thing waits', 'things wait')),
      },
    };
  }

  if (topic === 'delay' && first.about.deviationId && s.level === 'everything') {
    const delay = await delayToConfirm(deps, person, first.about.deviationId);
    if (!delay) return null;
    return {
      message: choice(
        cutLines(
          [
            bold(
              `${delay.recordedBy.name} says why step ${stepLabel(delay.stepKey ?? '')} is late`,
            ),
            `${delay.project.code} ${safe(delay.project.name)}`,
            '',
            ...(delay.reasonText ? [safe(delay.reasonText)] : []),
            ...(delay.cause.name ? [`Caused by: ${safe(delay.cause.name)}`] : []),
            ...(delay.newDate ? [`New date: ${dayName(delay.newDate, s.today)}`] : []),
          ].join('\n'),
          WA_LIMITS.body,
        ),
        [
          { id: `reason:${delay.id}`, title: 'Confirm it' },
          {
            id: `open:${deviationHref(delay.project.id, delay.id)}`,
            title: 'Look in COAL',
          },
        ],
      ),
      about: { ...place, ...knock('news') },
    };
  }

  // An answer carries what the person wrote with it: that is what was asked for.
  const said = tasks[0]?.notes.filter((n) => n.kind === 'done' || n.kind === 'late').at(-1)?.body;
  const declined = tasks[0]?.request?.declineReason;
  const extra = topic === 'answered' ? (said ?? declined) : null;
  const many = rows.length > 1;
  return {
    message: many
      ? noticeMessage(
          {
            title: `${rows.length} updates`,
            body: rows.map((r) => r.title).join('. '),
            path: first.link,
            code: null,
            stepKey: null,
          },
          s,
        )
      : notice(first, extra ?? null),
    about: { ...place, taskId: first.about.taskId ?? null, ...knock('news') },
  };

  function notice(n: NotificationRow, words: string | null = null): WaMessage {
    return noticeMessage(
      {
        title: n.title,
        body: words ? `${n.body} “${words}”` : n.body,
        path: n.link,
        code: codes.get(n.id) ?? null,
        stepKey: n.stepKey,
      },
      s,
    );
  }
}

/** The project code of each notification, by its id. */
export async function codesOf(
  deps: AppDeps,
  rows: NotificationRow[],
): Promise<Map<string, string>> {
  const codes = new Map<string, string>();
  for (const row of rows) {
    const place = row.projectId ? await placeOf(deps, row.projectId) : null;
    if (place) codes.set(row.id, place.project.code);
  }
  return codes;
}

/** Which of the things COAL asked this person to sign still wait for them. */
async function toSignOf(
  deps: AppDeps,
  person: LinkedPerson,
  rows: NotificationRow[],
): Promise<(WorkFacts & { briefId?: string | null })[]> {
  const [{ toSign }, requests] = await Promise.all([
    myWorkOf(deps, person),
    callAs<EndpointOutput<typeof listSignatureRequests>>(deps, person, 'signatures.list', {}),
  ]);
  const documentOf = new Map(requests.items.map((r) => [`sign:${r.id}`, r.documentId]));
  const wanted = toSign.filter((w) =>
    rows.some((r) =>
      r.about.taskId
        ? w.id === `task:${r.about.taskId}`
        : r.about.documentId
          ? documentOf.get(w.id) === r.about.documentId
          : // A reminder names the step: its sign-off is what waits.
            w.id.startsWith('task:') &&
            w.step?.key === r.stepKey &&
            w.path.includes(r.projectId ?? '-'),
    ),
  );
  return Promise.all(
    wanted.map(async (w) => {
      const projectId = /^\/projects\/([^?]+)/.exec(w.path)?.[1];
      const place = projectId ? await placeOf(deps, projectId) : null;
      return {
        ...w,
        project: place?.project ?? w.project,
        ...(w.id.startsWith('task:') &&
          w.step &&
          place?.isCheckpoint(w.step.key) && { briefId: `${projectId}:${w.step.key}` }),
      };
    }),
  );
}

const startOfDay = (deps: AppDeps): Date =>
  new Date(`${dateOfInstant(deps.now())}T00:00:00.000+05:30`);

const isPaused = (person: LinkedPerson, today: string): boolean =>
  !!person.link.pausedUntil && person.link.pausedUntil > today;

/**
 * Tells what is to be told at once: within the hours, one message for one thing that happened, and
 * no more a day than the admin allows besides new work. Beyond that it waits for the summary.
 */
export async function tellNow(deps: AppDeps): Promise<number> {
  if (!deps.whatsapp) return 0;
  const { orgId } = deps.config;
  const now = deps.now();
  const today = dateOfInstant(now);
  const [{ settings }, cal] = await Promise.all([
    loadWhatsAppSettings(deps.db, orgId),
    loadCalendar(deps.db, orgId),
  ]);
  if (!mayWrite(settings, today, timeOfInstant(now), cal)) return 0;
  const waiting = await deps.db
    .select({ userId: whatsappAlerts.userId, together: whatsappAlerts.together })
    .from(whatsappAlerts)
    .where(
      and(
        eq(whatsappAlerts.orgId, orgId),
        eq(whatsappAlerts.status, 'waiting'),
        eq(whatsappAlerts.delivery, 'now'),
      ),
    )
    .orderBy(asc(whatsappAlerts.createdAt), asc(whatsappAlerts.id))
    .limit(500);
  const groups = [...new Map(waiting.map((w) => [`${w.userId} ${w.together}`, w])).values()];
  let told = 0;
  for (const group of groups) {
    if (await tellGroup(deps, settings, group)) told += 1;
  }
  return told;
}

async function tellGroup(
  deps: AppDeps,
  settings: WhatsAppSettings,
  group: { userId: string; together: string },
): Promise<boolean> {
  const { orgId } = deps.config;
  const now = deps.now();
  return deps.db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(whatsappAlerts)
      .where(
        and(
          eq(whatsappAlerts.orgId, orgId),
          eq(whatsappAlerts.userId, group.userId),
          eq(whatsappAlerts.together, group.together),
          eq(whatsappAlerts.status, 'waiting'),
          eq(whatsappAlerts.delivery, 'now'),
        ),
      )
      .orderBy(asc(whatsappAlerts.createdAt), asc(whatsappAlerts.id))
      .for('update', { skipLocked: true });
    const [first] = rows;
    if (!first) return false;
    const link = await linkOfUser(tx, orgId, group.userId);
    const person = link ? await personOfLink(deps, link, first.id) : null;
    if (!person || isPaused(person, dateOfInstant(now))) {
      await close(tx, rows, 'dropped', now);
      return false;
    }
    if (!isAlwaysNow(first.topic)) {
      const today = await alertsSince(tx, orgId, group.userId, startOfDay(deps));
      if (today >= settings.maxPerDay) {
        await tx
          .update(whatsappAlerts)
          .set({ delivery: 'summary' })
          .where(
            inArray(
              whatsappAlerts.id,
              rows.map((r) => r.id),
            ),
          );
        return false;
      }
    }
    const built = await buildFor(deps, person, rows);
    await close(tx, rows, built ? 'told' : 'dropped', now);
    if (!built) return false;
    const purpose: Purpose = isAlwaysNow(first.topic) ? 'new_work' : 'alert';
    await queueMessage(tx, orgId, now, {
      userId: person.actor.userId,
      waUserId: person.link.waUserId,
      message: built.message,
      purpose,
      about: { ...built.about, alertIds: rows.map((r) => r.id) },
    });
    return true;
  });
}

async function buildFor(
  deps: AppDeps,
  person: LinkedPerson,
  rows: AlertRow[],
): Promise<Built | null> {
  const [first] = rows;
  if (!first) return null;
  const notifications = await findNotifications(
    deps.db,
    deps.config.orgId,
    rows.map((r) => r.notificationId),
  );
  return buildAlert(deps, person, first.topic, notifications, await codesOf(deps, notifications));
}

async function close(
  tx: Tx,
  rows: AlertRow[],
  status: 'told' | 'dropped',
  now: Date,
): Promise<void> {
  await tx
    .update(whatsappAlerts)
    .set({ status, closedAt: now })
    .where(
      inArray(
        whatsappAlerts.id,
        rows.map((r) => r.id),
      ),
    );
}

/** What was held until the person wrote, told as it stands now. */
export async function retell(
  deps: AppDeps,
  person: LinkedPerson,
  alertIds: string[],
): Promise<Built | null> {
  const rows = await deps.db
    .select()
    .from(whatsappAlerts)
    .where(
      and(
        eq(whatsappAlerts.orgId, deps.config.orgId),
        eq(whatsappAlerts.userId, person.actor.userId),
        inArray(whatsappAlerts.id, alertIds),
      ),
    );
  return buildFor(deps, person, rows);
}

/** What waits for the person's next summary. */
export async function alertsForSummary(
  ex: Executor,
  orgId: string,
  userId: string,
): Promise<{ alerts: AlertRow[]; notifications: NotificationRow[] }> {
  const alerts = await ex
    .select()
    .from(whatsappAlerts)
    .where(
      and(
        eq(whatsappAlerts.orgId, orgId),
        eq(whatsappAlerts.userId, userId),
        eq(whatsappAlerts.status, 'waiting'),
        eq(whatsappAlerts.delivery, 'summary'),
      ),
    )
    .orderBy(asc(whatsappAlerts.createdAt), asc(whatsappAlerts.id));
  const notifications = await findNotifications(
    ex,
    orgId,
    alerts.map((a) => a.notificationId),
  );
  return { alerts, notifications };
}

export async function closeAlerts(ex: Executor, ids: string[], now: Date): Promise<void> {
  if (ids.length === 0) return;
  await ex
    .update(whatsappAlerts)
    .set({ status: 'told', closedAt: now })
    .where(inArray(whatsappAlerts.id, ids));
}

/** The person's late work and signatures, whichever are late. */
export async function lateOf(deps: AppDeps, person: LinkedPerson): Promise<WorkFacts[]> {
  const work = await myWorkOf(deps, person);
  return [...work.tasks, ...work.toSign]
    .filter((w) => w.daysLate > 0)
    .sort((a, b) => b.daysLate - a.daysLate);
}

/**
 * Late work, for the roles that hear of it at once: one message a day at most, as often as the
 * admin set it to come up again, until the work is done.
 */
export async function tellLate(deps: AppDeps): Promise<number> {
  if (!deps.whatsapp) return 0;
  const { orgId } = deps.config;
  const now = deps.now();
  const s = sayingOf(deps);
  const [{ settings }, cal, links] = await Promise.all([
    loadWhatsAppSettings(deps.db, orgId),
    loadCalendar(deps.db, orgId),
    liveLinks(deps.db, orgId),
  ]);
  if (!mayWrite(settings, s.today, timeOfInstant(now), cal)) return 0;
  let told = 0;
  for (const link of links) {
    if (link.choice === 'fewer') continue;
    const person = await personOfLink(deps, link, `late:${s.today}`);
    if (!person || isPaused(person, s.today)) continue;
    const role = person.actor.roleKey;
    if (deliveryOf(settings, 'late', role) !== 'now') continue;
    if (await toldBefore(deps.db, orgId, link.userId, `late:${s.today}`)) continue;
    const late = await lateOf(deps, person);
    const comesUp = late.some((w) => repeatsToday(lateRepeatOf(settings, role), w.daysLate));
    const toldToday = await alertsSince(deps.db, orgId, link.userId, startOfDay(deps));
    if (!comesUp || toldToday >= settings.maxPerDay) {
      await nothingToSay(deps.db, orgId, now, {
        userId: link.userId,
        waUserId: link.waUserId,
        dedupeKey: `late:${s.today}`,
      });
      continue;
    }
    const id = await queueMessage(deps.db, orgId, now, {
      userId: link.userId,
      waUserId: link.waUserId,
      message: lateMessage(late, s),
      purpose: 'alert',
      about: { late: true, knock: { template: 'news', params: [firstName(person)] } },
      dedupeKey: `late:${s.today}`,
    });
    if (id) told += 1;
  }
  return told;
}
