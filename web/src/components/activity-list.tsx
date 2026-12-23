'use client';

import { stepLabel } from '@coal/shared';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { formatTime } from '@/lib/format';
import { flatten, useActivity } from '@/lib/queries';

type Values = Record<string, string | number>;

/** Turns an event's payload into the values its text needs. */
function valuesOf(payload: Record<string, unknown>): Values {
  const out: Values = {};
  for (const [key, value] of Object.entries(payload)) {
    if (typeof value === 'string' || typeof value === 'number') {
      out[key] = key === 'step' ? stepLabel(String(value)) : value;
    }
  }
  return out;
}

/** `bare`: without its own heading, where what holds it already names it. */
export function ActivityList({ projectId, bare = false }: { projectId: string; bare?: boolean }) {
  const t = useTranslations('project');
  const tA = useTranslations('activity');
  const activity = useActivity(projectId);
  const items = flatten(activity.data?.pages);

  const label = (type: string, payload: Record<string, unknown>) => {
    // Message keys can't contain dots, so `step.ready` is `step_ready`.
    const key = `type.${type.replace('.', '_')}` as Parameters<typeof tA>[0];
    if (type === 'project.route_changed' && typeof payload.stage === 'number') {
      return tA('type.project_route_taken', { stage: payload.stage });
    }
    if (type === 'project.route_changed') {
      // From before the next-stage rule (P166): the steps the project gained, and those it did
      // not have to do, each as "17a, 9".
      const steps = (name: 'added' | 'notNeeded') =>
        typeof payload[name] === 'string' && payload[name] ? payload[name] : null;
      const count = (list: string) => list.split(',').length;
      const added = steps('added');
      const notNeeded = steps('notNeeded');
      return [
        tA(key),
        ...(added ? [tA('routeAdded', { count: count(added), steps: added })] : []),
        ...(notNeeded ? [tA('routeNotNeeded', { count: count(notNeeded), steps: notNeeded })] : []),
      ].join(' · ');
    }
    // Someone who sees only the project's status gets no task titles (`presentActivity`).
    if (type === 'task.created' && typeof payload.title !== 'string') {
      return tA('type.task_created_plain');
    }
    return tA.has(key) ? tA(key, valuesOf(payload) as never) : tA('generic', { type });
  };

  return (
    <section className="grid gap-3">
      {!bare && <h2 className="section-title">{t('activity')}</h2>}
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('noActivity')}</p>
      ) : (
        <ul className="grid gap-1.5 text-sm">
          {items.map((e) => (
            <li key={e.id} className="grid gap-0.5">
              <span>{label(e.type, e.payload)}</span>
              <span className="text-xs text-muted-foreground">
                {e.actor.name
                  ? e.actor.type === 'user_via_ai'
                    ? tA('via', { name: e.actor.name })
                    : tA('by', { name: e.actor.name })
                  : tA('system')}{' '}
                · {formatTime(e.at)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {activity.hasNextPage && (
        <Button
          size="sm"
          variant="outline"
          className="justify-self-start"
          disabled={activity.isFetchingNextPage}
          onClick={() => void activity.fetchNextPage()}
        >
          {t('moreActivity')}
        </Button>
      )}
    </section>
  );
}
