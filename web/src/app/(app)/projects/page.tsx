'use client';

import { RUN_STATUSES, groupByLine, stepLabel, type StepRef } from '@coal/shared';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { HealthBadge } from '@/components/health-badge';
import { LineHeading } from '@/components/line-heading';
import { ProblemMessage } from '@/components/problem-message';
import { MilestoneStatusBadge } from '@/components/project-milestones';
import { selectClass } from '@/components/ui/select-class';
import { ProjectStatusBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { formatDate } from '@/lib/format';
import { flatten, useMe, useProjects } from '@/lib/queries';

/** How many of a project's open steps a row names before "+N more". */
const STEPS_SHOWN = 3;

/**
 * Every project's status is open to everyone signed in (docs/roles-and-access.md#what-people-can-see).
 * A row says only what a person needs to place the project: the steps it is at now, its launch and
 * its next milestone.
 */
export default function ProjectsPage() {
  const t = useTranslations('projects');
  const tM = useTranslations('milestones');
  const tStatus = useTranslations('status');
  const { data: me } = useMe();
  const [status, setStatus] = useState<(typeof RUN_STATUSES)[number] | ''>('');
  const projects = useProjects(status);
  const items = flatten(projects.data?.pages);
  const isVp = me?.role.key === 'vp';

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6 px-4 pt-8 pb-16 sm:px-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">{t('title')}</h1>
          <p className="mt-1.5 text-[15px] text-muted-foreground">{t('intro')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {/* What every project must produce, for everyone to read. Rarely changed, so it is here and not in the top bar. */}
          <Button asChild variant="outline">
            <Link href="/documents">{t('documents')}</Link>
          </Button>
          {isVp && (
            <Button asChild>
              <Link href="/projects/new">{t('start')}</Link>
            </Button>
          )}
        </div>
      </div>

      <div className="grid max-w-xs gap-2">
        <Label htmlFor="status">{t('filterStatus')}</Label>
        <select
          id="status"
          className={selectClass}
          value={status}
          onChange={(e) => setStatus(e.target.value as typeof status)}
        >
          <option value="">{t('filterAll')}</option>
          {RUN_STATUSES.map((s) => (
            <option key={s} value={s}>
              {tStatus(s)}
            </option>
          ))}
        </select>
      </div>

      <ProblemMessage error={projects.error} />
      {projects.isSuccess && items.length === 0 && (
        <p className="empty-note">{isVp ? t('noneForVp') : t('none')}</p>
      )}
      <div className="grid gap-7">
        {groupByLine(items, (p) => p.productLine).map((group) => (
          <section key={group.key} className="grid gap-3">
            <LineHeading
              as="h2"
              name={group.name}
              count={projects.hasNextPage ? undefined : group.items.length}
            />
            <ul className="grid gap-3">
              {group.items.map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/projects/${p.id}`}
                    className="group surface-link flex flex-wrap items-center justify-between gap-x-4 gap-y-3 p-5"
                  >
                    <div className="grid min-w-0 flex-1 gap-1">
                      <span className="font-heading text-[17px] leading-snug font-bold">
                        {p.name}{' '}
                        <span className="font-sans text-[13px] font-medium text-muted-foreground">
                          {p.code}
                        </span>
                      </span>
                      {p.currentSteps.length > 0 && (
                        <span className="text-[13px]">
                          <span className="text-muted-foreground">{t('nowAt')}</span>{' '}
                          {stepNames(p.currentSteps)}
                          {p.currentSteps.length > STEPS_SHOWN && (
                            <span className="text-muted-foreground">
                              {' '}
                              {t('moreSteps', { count: p.currentSteps.length - STEPS_SHOWN })}
                            </span>
                          )}
                        </span>
                      )}
                      {p.forecastLaunch && (
                        <span className="text-[13px] text-muted-foreground">
                          {t('launch', { date: formatDate(p.forecastLaunch) })}
                        </span>
                      )}
                      {p.nextMilestone && (
                        <span className="flex flex-wrap items-center gap-1.5 text-[13px]">
                          <span className="text-muted-foreground">{tM('next')}</span>
                          <span>
                            {p.nextMilestone.targetDate
                              ? t('milestoneBy', {
                                  title: p.nextMilestone.title,
                                  date: formatDate(p.nextMilestone.targetDate),
                                })
                              : p.nextMilestone.title}
                          </span>
                          {['late', 'at_risk'].includes(p.nextMilestone.status) && (
                            <MilestoneStatusBadge
                              status={p.nextMilestone.status}
                              daysLate={p.nextMilestone.daysLate}
                            />
                          )}
                        </span>
                      )}
                    </div>
                    <span className="flex items-center gap-2">
                      <HealthBadge health={p.health} />
                      <ProjectStatusBadge status={p.status} />
                      <ArrowRight
                        aria-hidden
                        className="size-4 -translate-x-1.5 text-primary opacity-0 transition-[opacity,translate] duration-300 ease-out-soft group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100"
                      />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {projects.hasNextPage && (
        <Button
          variant="outline"
          className="justify-self-start"
          disabled={projects.isFetchingNextPage}
          onClick={() => void projects.fetchNextPage()}
        >
          {t('more')}
        </Button>
      )}
    </div>
  );
}

/** "5 Action plan, 6 Raw material": the first few open steps, as a person numbers them (P118). */
function stepNames(steps: StepRef[]): string {
  return steps
    .slice(0, STEPS_SHOWN)
    .map((step) => `${stepLabel(step.key)} ${step.name}`)
    .join(', ');
}
