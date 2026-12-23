import {
  checkpointsSection,
  comesOn,
  comingUpSection,
  countOf,
  dateOfInstant,
  dayName,
  delaysSection,
  givenSection,
  measuresSection,
  myProjectsSection,
  myWorkSection,
  needsToday,
  newsSection,
  projectsSection,
  summariesOf,
  summaryMessage,
  teamSection,
  timeOfInstant,
  type Option,
  type Saying,
  type SummaryPart,
  type SummarySection,
  type WaMessage,
  type WhatsAppSummary,
} from '@coal/shared';
import type { AppDeps } from '../../core/deps';
import { leadsPeople } from '../org/chart';
import { loadCalendar } from '../schedule/calendar';
import { getWidget } from '../widgets/service';
import { alertsForSummary, closeAlerts, codesOf, firstName } from './alerts';
import { liveLinks, personOfLink, type LinkedPerson } from './links';
import { dropHeldSummaries, nothingToSay, queueMessage, toldBefore } from './messages';
import { loadWhatsAppSettings } from './settings';
import type { MessageAbout } from './tables';
import { givenBy, myWorkOf, sayingOf, widgetOf } from './work';

/** A summary missed while COAL was down still comes within this many minutes, not at any hour. */
const LATE_BY_MINUTES = 180;

interface Section {
  section: SummarySection;
  options: Option[];
}
const alone = (section: SummarySection): Section => ({ section, options: [] });

/** One part of a summary, from the widget the person's Dashboard counts it with. */
async function sectionOf(
  deps: AppDeps,
  person: LinkedPerson,
  part: SummaryPart,
  s: Saying,
): Promise<Section> {
  switch (part) {
    case 'my-work':
      return myWorkSection(await myWorkOf(deps, person), s);
    case 'team-workload':
      // For whoever leads people; the widget refuses anyone else.
      return leadsPeople(person.actor.positionKey)
        ? alone(teamSection(await widgetOf(deps, person, 'team-workload')))
        : alone({ title: '', lines: [], matters: false });
    case 'pipeline': {
      // The card's own numbers: the running projects by health.
      const data = await getWidget(deps, person.ctx, person.actor, 'pipeline', {
        view: 'compact',
        size: 'board',
      });
      return projectsSection(data, s);
    }
    case 'my-projects':
      return myProjectsSection(await widgetOf(deps, person, 'my-projects'), s);
    case 'delays-risks':
      return alone(delaysSection(await widgetOf(deps, person, 'delays-risks'), s));
    case 'upcoming-checkpoints':
      return alone(checkpointsSection(await widgetOf(deps, person, 'upcoming-checkpoints'), s));
    case 'coming-up':
      return alone(comingUpSection(await widgetOf(deps, person, 'coming-up'), s));
    case 'given':
      return alone(givenSection(await givenBy(deps, person), s));
    case 'how-its-going':
      return alone(measuresSection(await widgetOf(deps, person, 'how-its-going')));
  }
}

export interface BuiltSummary {
  message: WaMessage;
  about: MessageAbout;
  /** Something in it needs the person, or is worth telling. */
  matters: boolean;
  /** The alerts it tells, to be closed once it is on its way. */
  alertIds: string[];
}

/**
 * These summaries for one person, as one message. `news`: with what happened since the last one
 * and was not told at once.
 */
export async function buildSummary(
  deps: AppDeps,
  person: LinkedPerson,
  summaries: Pick<WhatsAppSummary, 'id' | 'name' | 'parts'>[],
  options: { news: boolean },
): Promise<BuiltSummary> {
  const s = sayingOf(deps);
  const { alerts, notifications } = options.news
    ? await alertsForSummary(deps.db, deps.config.orgId, person.actor.userId)
    : { alerts: [], notifications: [] };
  const hasMyWork = summaries.some((x) => x.parts.includes('my-work'));
  // What to sign and what to give out is in My work already.
  const news = notifications.filter(
    (n) => !(hasMyWork && ['to_sign', 'to_assign', 'due'].includes(n.topic)),
  );
  const codes = await codesOf(deps, news);
  const built = await Promise.all(
    summaries.map(async (x, i) => {
      const sections = await Promise.all(x.parts.map((part) => sectionOf(deps, person, part, s)));
      if (i === 0 && news.length > 0) {
        sections.push(
          alone(
            newsSection(
              news.map((n) => ({
                title: n.title,
                code: codes.get(n.id) ?? null,
                stepKey: n.stepKey,
              })),
              s,
            ),
          ),
        );
      }
      return { name: x.name, sections };
    }),
  );
  const rows = new Map(
    built.flatMap((x) => x.sections.flatMap((sec) => sec.options)).map((o) => [o.id, o]),
  );
  const needs = hasMyWork ? needsToday(await myWorkOf(deps, person), s.today) : [];
  const late = needs.filter((w) => w.daysLate > 0).length;
  const message = summaryMessage(
    built.map((x) => ({ name: x.name, sections: x.sections.map((sec) => sec.section) })),
    [...rows.values()],
    s,
  );
  return {
    message,
    about: {
      summaryIds: summaries.map((x) => x.id),
      // "0 things to do" is no reason to open it: then it is a summary like any other.
      knock:
        needs.length > 0
          ? {
              template: 'my_day',
              params: [firstName(person), countOf(needs.length, 'thing'), String(late)],
            }
          : { template: 'summary', params: [firstName(person), dayName(s.today, s.today)] },
    },
    matters: built.some((x) => x.sections.some((sec) => sec.section.matters)),
    alertIds: alerts.map((a) => a.id),
  };
}

const minutesOf = (time: string): number => {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return h * 60 + m;
};

/**
 * Sends the summaries whose time has come, once each day: two at the same time as one message, and
 * none that has nothing to say (docs/whatsapp-messages.md#what-holds-whatever-the-admin-sets).
 */
export async function sendSummaries(deps: AppDeps): Promise<number> {
  if (!deps.whatsapp) return 0;
  const { orgId } = deps.config;
  const now = deps.now();
  const today = dateOfInstant(now);
  const time = timeOfInstant(now);
  const [{ settings }, cal] = await Promise.all([
    loadWhatsAppSettings(deps.db, orgId),
    loadCalendar(deps.db, orgId),
  ]);
  const due = settings.summaries.filter(
    (x) =>
      comesOn(x.when, today, cal) &&
      time >= x.at &&
      time < settings.hours.to &&
      minutesOf(time) - minutesOf(x.at) < LATE_BY_MINUTES,
  );
  if (due.length === 0) return 0;
  let sent = 0;
  for (const link of await liveLinks(deps.db, orgId)) {
    if (link.pausedUntil && link.pausedUntil > today) continue;
    const person = await personOfLink(deps, link, `summary:${today}`);
    if (!person) continue;
    const mine = summariesOf({ ...settings, summaries: due }, person.actor.roleKey);
    for (const at of new Set(mine.map((x) => x.at))) {
      if (
        await sendOne(
          deps,
          person,
          mine.filter((x) => x.at === at),
          `summary:${today}:${at}`,
        )
      )
        sent += 1;
    }
  }
  return sent;
}

async function sendOne(
  deps: AppDeps,
  person: LinkedPerson,
  summaries: WhatsAppSummary[],
  dedupeKey: string,
): Promise<boolean> {
  const { orgId } = deps.config;
  if (await toldBefore(deps.db, orgId, person.actor.userId, dedupeKey)) return false;
  const built = await buildSummary(deps, person, summaries, { news: true });
  if (!built.matters) {
    await nothingToSay(deps.db, orgId, deps.now(), {
      userId: person.actor.userId,
      waUserId: person.link.waUserId,
      dedupeKey,
    });
    return false;
  }
  return deps.db.transaction(async (tx) => {
    await dropHeldSummaries(tx, orgId, person.actor.userId);
    const id = await queueMessage(tx, orgId, deps.now(), {
      userId: person.actor.userId,
      waUserId: person.link.waUserId,
      message: built.message,
      purpose: 'summary',
      about: built.about,
      dedupeKey,
    });
    if (id) await closeAlerts(tx, built.alertIds, deps.now());
    return id !== null;
  });
}

/** The summaries a person's role gets, by their ids, as the admin has them now. */
export async function summariesById(deps: AppDeps, ids: string[]): Promise<WhatsAppSummary[]> {
  const { settings } = await loadWhatsAppSettings(deps.db, deps.config.orgId);
  return settings.summaries.filter((x) => ids.includes(x.id));
}
