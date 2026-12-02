import {
  WIDGET_INFOS,
  resolveCards,
  widgetByKey,
  type CardSize,
  type WidgetData,
  type WidgetKey,
} from '@coal/shared';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';
import { toError } from '../permissions';
import { loadCalendar, loadSettings } from '../schedule/calendar';
import { dateOfInstant } from '@coal/shared';
import { AUDIENCE_NAMES, matchesAudience } from './audience';
import { groupedByLine, type WidgetContext, type WidgetHandler } from './context';
import { delaysAndRisks } from './delays';
import { messages } from './messages';
import { howItsGoing, teamWorkload } from './people';
import { myProjects, pipeline, upcomingCheckpoints } from './projects';
import { comingUp, myTasks, waitingSignature } from './tasks';
import { cardsOfRole } from './views';
import { myWork } from './work';

const HANDLERS: Record<WidgetKey, WidgetHandler> = {
  'my-work': myWork,
  'my-tasks': myTasks,
  'waiting-signature': waitingSignature,
  'coming-up': comingUp,
  'upcoming-checkpoints': upcomingCheckpoints,
  'my-projects': myProjects,
  pipeline,
  'delays-risks': delaysAndRisks,
  'team-workload': teamWorkload,
  'how-its-going': howItsGoing,
  messages,
};

/** A widget is open to the people it has something for (its audience). */
const mayUse = (actor: Actor, key: WidgetKey): boolean => {
  const definition = widgetByKey(key);
  return !!definition && matchesAudience(actor, definition.audience);
};

/**
 * My Dashboard: the cards of my role's view that have something for me, in order, and every
 * widget I may open. The view says what is shown; it never decides what I may see.
 */
export async function listWidgets(deps: AppDeps, ctx: RequestContext, actor: Actor) {
  const cards = await cardsOfRole(deps.db, ctx.orgId, actor.roleKey);
  return {
    cards: resolveCards(cards, (key) => mayUse(actor, key)),
    widgets: WIDGET_INFOS.filter((w) => mayUse(actor, w.key)),
  };
}

export async function getWidget(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  key: WidgetKey,
  query: {
    view: 'compact' | 'expanded';
    size?: CardSize | undefined;
    tab?: string | undefined;
    'filter[project]'?: string | undefined;
    'filter[step]'?: string | undefined;
    'filter[kind]'?: string | undefined;
    'filter[due]'?: string | undefined;
    'filter[line]'?: string | undefined;
    'filter[stage]'?: string | undefined;
    'filter[health]'?: string | undefined;
    'filter[show]'?: string | undefined;
  },
): Promise<WidgetData> {
  const definition = widgetByKey(key);
  if (!definition || !mayUse(actor, key)) {
    throw toError({
      allowed: false,
      code: 'NOT_ALLOWED',
      whoCan: definition ? [AUDIENCE_NAMES[definition.audience]] : [],
    });
  }
  const now = deps.now();
  const w: WidgetContext = {
    deps,
    ctx,
    actor,
    now,
    today: dateOfInstant(now),
    cal: await loadCalendar(deps.db, ctx.orgId),
    settings: await loadSettings(deps.db, ctx.orgId),
    view: query.view,
    size: query.view === 'compact' ? (query.size ?? null) : null,
    tab: query.tab ?? null,
    filters: {
      project: query['filter[project]'],
      step: query['filter[step]'],
      kind: query['filter[kind]'],
      due: query['filter[due]'],
      line: query['filter[line]'],
      stage: query['filter[stage]'],
      health: query['filter[health]'],
      // Only a part the widget has: anything else shows all of it.
      show: definition.shows?.includes(query['filter[show]'] ?? '')
        ? query['filter[show]']
        : undefined,
    },
  };
  const body = await HANDLERS[key](w);
  return {
    key,
    view: query.view,
    asOf: now.toISOString(),
    ...body,
    breakdown: body.breakdown ?? null,
    rows: groupedByLine(body.rows),
  };
}
