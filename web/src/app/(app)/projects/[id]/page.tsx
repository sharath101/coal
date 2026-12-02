'use client';

import type { StepView } from '@coal/shared';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import { ActivityList } from '@/components/activity-list';
import { ProjectSources } from '@/components/attachments-sources';
import { HealthBadge } from '@/components/health-badge';
import { canRecordAtStep } from '@/components/prerequisites';
import { HealthReasons, LaunchDates, useHealthReasonText } from '@/components/project-health';
import { ProjectMilestones } from '@/components/project-milestones';
import { ProjectActions } from '@/components/project-actions';
import { AskAiLink } from '@/components/ask-ai';
import { ProblemMessage } from '@/components/problem-message';
import { ProjectStatusBadge } from '@/components/status-badge';
import { StepCard } from '@/components/step-card';
import { TeamPanel } from '@/components/team-panel';
import { TimelinePanel } from '@/components/timeline-panel';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  useProject,
  useProjectDocuments,
  useProjectRoute,
  useRefreshProject,
  useSources,
} from '@/lib/queries';

/** A step that someone is working on or signing: its stage is shown open. */
const LIVE = ['in_progress', 'in_review', 'returned'];
const FINISHED = ['approved', 'done', 'cancelled'];

export default function ProjectPage() {
  return (
    <Suspense fallback={null}>
      <ProjectView />
    </Suspense>
  );
}

/**
 * The project page: the route by stage, with each step's state and what you may do now, and a
 * Timeline tab with the dates. `?tab=timeline` opens the tab; `?step=12` opens and shows a step.
 * It shows little (P143): the stages nobody is working in are one line each, and the project's
 * description, sources and activity open on asking. The team and the milestones stay in view.
 */
function ProjectView() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations('project');
  const tProjects = useTranslations('projects');
  const tSources = useTranslations('attachments');
  const tHealth = useTranslations('health');
  const [about, setAbout] = useState(false);
  const sources = useSources(id);
  const router = useRouter();
  const search = useSearchParams();
  const tab = search.get('tab') === 'timeline' ? 'timeline' : 'route';
  const focusedStep = search.get('step');
  const project = useProject(id);
  const route = useProjectRoute(id);
  const documents = useProjectDocuments(id);
  const refresh = useRefreshProject(id);
  const reasonText = useHealthReasonText();
  const changed = () => void refresh();

  if (project.error || route.error) {
    return (
      <div className="p-6">
        <ProblemMessage error={project.error ?? route.error} />
      </div>
    );
  }
  if (!project.data || !route.data) return null;
  const p = project.data;
  const r = route.data;

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-6 p-4 sm:p-6">
      <header className="grid gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">
            <span className="font-mono text-lg text-muted-foreground">{p.code}</span> · {p.name}
          </h1>
          <ProjectStatusBadge status={p.status} />
          <HealthBadge health={p.health} title={p.healthReasons.map(reasonText).join('\n')} />
        </div>
        <p className="text-sm text-muted-foreground">
          {p.productLine.name} · {tProjects('stage', { stage: p.stage })}
        </p>
        <LaunchDates plannedLaunch={p.plannedLaunch} forecastLaunch={p.forecastLaunch} />
        {p.status === 'on_hold' && p.holdReason && (
          <p className="rounded-md bg-warning p-3 text-sm text-warning-foreground">
            {t('holdReason', { reason: p.holdReason })}
          </p>
        )}
        {p.status === 'dropped' && p.dropReason && (
          <p className="rounded-md bg-muted p-3 text-sm">
            {t('dropReason', { reason: p.dropReason })}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <ProjectActions project={p} onChanged={changed} />
          <AskAiLink pin={{ projectId: id }} />
          <Button size="sm" variant="ghost" onClick={() => setAbout(true)}>
            {t('about')}
          </Button>
        </div>
      </header>

      <Dialog open={about} onOpenChange={setAbout}>
        <DialogContent className="text-sm">
          <DialogTitle className="text-lg font-semibold">
            {t('aboutTitle', { code: p.code, name: p.name })}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {p.productLine.name} · {tProjects('stage', { stage: p.stage })} ·{' '}
            {t('startedBy', { name: p.createdBy })}
          </DialogDescription>
          {p.description && <p className="whitespace-pre-line">{p.description}</p>}
          {p.healthReasons.length > 0 && p.health && (
            <div className="grid gap-1">
              <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {t('aboutHealth', { health: tHealth(p.health).toLowerCase() })}
              </h3>
              <HealthReasons reasons={p.healthReasons} />
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t('signOffNote')}</p>
          <div>
            <Button variant="outline" onClick={() => setAbout(false)}>
              {t('close')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Tabs
        value={tab}
        onValueChange={(value) =>
          router.replace(
            value === 'timeline' ? `/projects/${id}?tab=timeline` : `/projects/${id}`,
            {
              scroll: false,
            },
          )
        }
      >
        <TabsList aria-label={t('views')}>
          <TabsTrigger value="route">{t('route')}</TabsTrigger>
          <TabsTrigger value="timeline">{t('timeline')}</TabsTrigger>
        </TabsList>

        <TabsContent value="timeline" className="mt-6">
          <TimelinePanel projectId={id} route={r} milestones={p.milestones} />
        </TabsContent>

        <TabsContent value="route" className="mt-6 grid gap-8 lg:grid-cols-[1fr_20rem]">
          <div className="grid content-start gap-6">
            <ProblemMessage error={documents.error} />
            {r.openCorrectiveActions > 0 && (
              <p className="text-sm font-medium">
                {t('corrective', { count: r.openCorrectiveActions })}
              </p>
            )}

            <section className="grid gap-6" aria-label={t('route')}>
              {r.stages.map((stage) => {
                const steps = r.steps.filter((s: StepView) => s.stage === stage.no);
                // A stage nobody is working in is one line, until someone opens it.
                const live = steps.some(
                  (s) =>
                    LIVE.includes(s.status) || s.key === focusedStep || canRecordAtStep(r, s.key),
                );
                const finished = steps.filter((s) => FINISHED.includes(s.status)).length;
                return (
                  <details key={stage.no} open={live} className="group">
                    <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1 rounded-md py-1">
                      <h2 className="text-sm font-medium tracking-wide text-muted-foreground uppercase">
                        {t('stageHeading', { no: stage.no, name: stage.name })}
                      </h2>
                      <span className="text-xs text-muted-foreground">
                        {t('stageProgress', { done: finished, total: steps.length })}
                      </span>
                      <span
                        aria-hidden
                        className="ml-auto text-xs text-muted-foreground group-open:hidden"
                      >
                        {t('show')}
                      </span>
                      <span
                        aria-hidden
                        className="ml-auto hidden text-xs text-muted-foreground group-open:inline"
                      >
                        {t('hide')}
                      </span>
                    </summary>
                    <ul className="mt-2 grid gap-2">
                      {steps.map((step) => (
                        <StepCard
                          key={`${step.key}-${step.iteration}`}
                          projectId={id}
                          step={step}
                          route={r}
                          documents={(documents.data ?? []).filter((d) => d.stepKey === step.key)}
                          focused={step.key === focusedStep}
                          onChanged={changed}
                        />
                      ))}
                    </ul>
                  </details>
                );
              })}
            </section>
          </div>

          <aside className="grid content-start gap-8">
            <TeamPanel project={p} onChanged={changed} />
            <ProjectMilestones
              project={p}
              stages={r.stages}
              steps={r.steps
                .filter((s) => !['approved', 'done', 'cancelled'].includes(s.status))
                .map((s) => ({ key: s.key, name: s.name, stage: s.stage }))}
              onChanged={changed}
            />
            <details className="rounded-lg border">
              <summary className="cursor-pointer list-none p-3 text-sm font-medium">
                {tSources('projectTitle')}
                <span className="font-normal text-muted-foreground">
                  {' · '}
                  {
                    (sources.data ?? []).filter(
                      (s) => !s.target.stepKey && !s.target.documentId && !s.target.taskId,
                    ).length
                  }
                </span>
              </summary>
              <div className="border-t p-3">
                <ProjectSources projectId={id} bare />
              </div>
            </details>
            <details className="rounded-lg border">
              <summary className="cursor-pointer list-none p-3 text-sm font-medium">
                {t('activity')}
              </summary>
              <div className="border-t p-3">
                <ActivityList projectId={id} bare />
              </div>
            </details>
          </aside>
        </TabsContent>
      </Tabs>
    </div>
  );
}
