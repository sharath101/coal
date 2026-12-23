import {
  ALERT_TOPICS,
  DEFAULT_WHATSAPP_SETTINGS,
  addCalendarDays,
  dateOfInstant,
  settingsProblems,
  WhatsAppSettings,
  type AlertTopic,
  type WhatsAppProblem,
  type WhatsAppSetup,
} from '@coal/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { change } from '../../core/db/change';
import type { Executor } from '../../core/db/client';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';
import { AppError, validationFailed } from '../../core/http/errors';
import { countByTopic } from '../notifications/service';
import { loadCalendar, readSetting, writeSetting } from '../schedule/calendar';
import { listActiveUsers, rolesWithPeople } from '../users/service';
import { whatsappLinks } from './tables';

const KEY = 'whatsapp';
/** The version of settings nobody has saved yet. */
const UNSAVED = 'start';
/** How far back the page looks to say about how many messages the settings make. */
const LOOK_BACK_DAYS = 14;

/**
 * What the admin set, or what COAL starts with. The starting ones are used until the admin saves
 * and are never written, so a deploy can't put them back over what was saved.
 */
export async function loadWhatsAppSettings(
  ex: Executor,
  orgId: string,
  options: { forUpdate?: boolean } = {},
): Promise<{ settings: WhatsAppSettings; version: string }> {
  const row = await readSetting(ex, orgId, KEY, options);
  const parsed = row ? WhatsAppSettings.safeParse(row.value) : null;
  return parsed?.success
    ? { settings: parsed.data, version: (row as { updatedAt: Date }).updatedAt.toISOString() }
    : { settings: DEFAULT_WHATSAPP_SETTINGS, version: UNSAVED };
}

/** The page: the settings, and each role in numbers. The admin sees how many, never who. */
export async function whatsappSetup(deps: AppDeps, ex: Executor): Promise<WhatsAppSetup> {
  const { orgId } = deps.config;
  const now = deps.now();
  const since = new Date(now.getTime() - LOOK_BACK_DAYS * 86_400_000);
  const [{ settings, version }, roles, people, links, counts, cal] = await Promise.all([
    loadWhatsAppSettings(ex, orgId),
    rolesWithPeople(ex, orgId),
    listActiveUsers(ex, orgId),
    ex
      .select()
      .from(whatsappLinks)
      .where(and(eq(whatsappLinks.orgId, orgId), isNull(whatsappLinks.endedAt))),
    countByTopic(ex, orgId, since),
    loadCalendar(ex, orgId),
  ]);
  const today = dateOfInstant(now);
  const workingDays = Math.max(
    1,
    Array.from({ length: LOOK_BACK_DAYS }, (_, i) => addCalendarDays(today, -i)).filter((d) =>
      cal.isWorkingDay(d),
    ).length,
  );
  const roleOf = new Map(people.map((p) => [p.id, p.roleKey]));
  return {
    available: deps.whatsapp !== null,
    settings,
    saved: version !== UNSAVED,
    version,
    roles: roles.map((role) => {
      const mine = links.filter((l) => roleOf.get(l.userId) === role.key);
      const rates: Partial<Record<AlertTopic, number>> = {};
      for (const topic of ALERT_TOPICS) {
        const n = counts
          .filter((c) => c.topic === topic && roleOf.get(c.userId) === role.key)
          .reduce((sum, c) => sum + c.n, 0);
        if (n > 0 && role.people > 0)
          rates[topic] = Math.round((n / role.people / workingDays) * 100) / 100;
      }
      return {
        key: role.key,
        name: role.name,
        people: role.people,
        linked: mine.length,
        quieter: mine.filter(
          (l) => l.choice === 'fewer' || (l.pausedUntil !== null && l.pausedUntil > today),
        ).length,
        rates,
      };
    }),
  };
}

const PROBLEM_TEXT: Record<WhatsAppProblem['code'], (p: WhatsAppProblem) => string> = {
  hours_reversed: () => 'The hours end before they start.',
  summary_no_roles: (p) => `Choose who gets "${nameOf(p)}".`,
  summary_empty: (p) => `Choose what "${nameOf(p)}" holds.`,
  summary_outside_hours: (p) => `"${nameOf(p)}" comes at a time when COAL may not write.`,
  summary_same_name: (p) => `Two summaries are called "${nameOf(p)}".`,
  unknown_role: (p) => `There is no such role: ${'role' in p ? p.role : ''}.`,
};
const nameOf = (p: WhatsAppProblem) => ('summary' in p ? p.summary : '');

export async function saveWhatsAppSettings(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  next: WhatsAppSettings,
  ifMatch: string | undefined,
): Promise<WhatsAppSetup> {
  if (!ifMatch) throw validationFailed('Send If-Match with the version you saw.', 'If-Match');
  return change(deps.db, ctx, async (tx, log) => {
    const { settings: before, version } = await loadWhatsAppSettings(tx, ctx.orgId, {
      forUpdate: true,
    });
    if (ifMatch.replace(/"/g, '') !== version) {
      throw new AppError(
        412,
        'VERSION_CONFLICT',
        'These settings have changed since you opened the page. Look at them again.',
      );
    }
    const roles = (await rolesWithPeople(tx, ctx.orgId)).map((r) => r.key);
    const [problem] = settingsProblems(next, roles);
    if (problem) throw validationFailed(PROBLEM_TEXT[problem.code](problem), 'summaries');
    await writeSetting(tx, ctx.orgId, KEY, next, { userId: actor.userId, at: deps.now() });
    log.audit({
      action: 'whatsapp.settings_changed',
      recordType: 'settings',
      recordId: ctx.orgId,
      before: { ...before },
      after: { ...next },
    });
    return whatsappSetup(deps, tx);
  });
}
