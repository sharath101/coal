'use client';

import { groupByLine } from '@coal/shared';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import { LineHeading } from '@/components/line-heading';
import { NewTaskDialog } from '@/components/new-task-dialog';
import { ProblemMessage } from '@/components/problem-message';
import { TaskRow } from '@/components/task-row';
import { WaitingSignatures } from '@/components/waiting-signatures';
import { Button } from '@/components/ui/button';
import { flatten, useTasks } from '@/lib/queries';
import { cn } from '@/lib/utils';

type Scope = 'mine' | 'assign' | 'queue' | 'sent';
const SCOPES: Scope[] = ['mine', 'assign', 'queue', 'sent'];

export default function TasksPage() {
  return (
    <Suspense fallback={null}>
      <Tasks />
    </Suspense>
  );
}

/**
 * My tasks: what is assigned to me, what waits for me to give to one of my people (P164), what
 * waits in my role's queue, and what I gave others. To assign and the queue are there only for
 * someone who has anything in them.
 */
function Tasks() {
  const t = useTranslations('tasks');
  const asked = useSearchParams().get('scope') as Scope | null;
  const [scope, setScope] = useState<Scope>(asked && SCOPES.includes(asked) ? asked : 'mine');
  const [status, setStatus] = useState<'active' | 'closed'>('active');
  const [creating, setCreating] = useState(false);
  const tasks = useTasks(scope, status);
  const items = flatten(tasks.data?.pages);
  const toAssign = flatten(useTasks('assign', 'active').data?.pages).length;
  const queued = flatten(useTasks('queue', 'active').data?.pages).length;

  const tab = (active: boolean) =>
    cn(
      'h-8 cursor-pointer rounded-[9px] px-3.5 text-[13px] font-semibold transition-[background-color,box-shadow,color] duration-200 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30',
      active ? 'bg-card shadow-pill' : 'text-muted-foreground hover:text-foreground',
    );

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6 px-4 pt-8 pb-16 sm:px-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">{t('title')}</h1>
          <p className="mt-1.5 text-[15px] text-muted-foreground">{t('intro')}</p>
        </div>
        <Button onClick={() => setCreating(true)}>{t('new')}</Button>
      </div>
      <NewTaskDialog open={creating} onOpenChange={setCreating} />

      <WaitingSignatures />

      <div className="flex flex-wrap gap-4">
        <div className="flex gap-1 rounded-xl bg-secondary p-1">
          <button className={tab(scope === 'mine')} onClick={() => setScope('mine')}>
            {t('mine')}
          </button>
          {(toAssign > 0 || scope === 'assign') && (
            <button className={tab(scope === 'assign')} onClick={() => setScope('assign')}>
              {t('assignScope')}
            </button>
          )}
          {(queued > 0 || scope === 'queue') && (
            <button className={tab(scope === 'queue')} onClick={() => setScope('queue')}>
              {t('queue')}
            </button>
          )}
          <button className={tab(scope === 'sent')} onClick={() => setScope('sent')}>
            {t('sent')}
          </button>
        </div>
        <div className="flex gap-1 rounded-xl bg-secondary p-1">
          <button className={tab(status === 'active')} onClick={() => setStatus('active')}>
            {t('active')}
          </button>
          <button className={tab(status === 'closed')} onClick={() => setStatus('closed')}>
            {t('closed')}
          </button>
        </div>
      </div>

      <ProblemMessage error={tasks.error} />
      {tasks.isSuccess && items.length === 0 && <p className="empty-note">{t('none')}</p>}
      <div className="grid gap-7">
        {groupByLine(items, (task) => task.productLine).map((group) => (
          <section key={group.key} className="grid gap-3">
            {items.some((task) => task.productLine) && (
              <LineHeading
                as="h2"
                name={group.name}
                count={tasks.hasNextPage ? undefined : group.items.length}
              />
            )}
            <ul className="grid gap-3">
              {group.items.map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  sent={scope === 'sent'}
                  assign={scope === 'assign'}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
      {tasks.hasNextPage && (
        <Button
          variant="outline"
          className="justify-self-start"
          disabled={tasks.isFetchingNextPage}
          onClick={() => void tasks.fetchNextPage()}
        >
          {t('more')}
        </Button>
      )}
    </div>
  );
}
