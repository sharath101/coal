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
import { DeviationBox } from '@/components/deviation-box';
import { DocumentBox } from '@/components/document-box';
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
 * Timeline tab with the dates. `?tab=timeline` opens the tab; `?step=12` opens and shows a step;
 * `?document=` opens that document in a box over the page, at its step (P157), and `?deviation=`
 * that deviation, where it is confirmed (P168).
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
  const openDocument = search.get('document');
  const openDeviation = search.get('deviation');
  const project = useProject(id);
  const route = useProjectRoute(id);
  const documents = useProjectDocuments(id);
  // A link to a document may not name its step: the document says which it is.
  const focusedStep =
    search.get('step') ??
    (openDocument ? (documents.data?.find((d) => d.id === openDocument)?.stepKey ?? null) : null);
  const closeBox = (box: 'document' | 'deviation') => {
    const next = new URLSearchParams(search.toString());
    next.delete(box);
    const query = next.toString();
    router.replace(query ? `/projects/${id}?${query}` : `/projects/${id}`, { scroll: false });
  };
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
    <div className="mx-auto grid w-full max-w-[76rem] gap-7 px-4 pt-8 pb-16 sm:px-8">
      {/* The project at a glance, on one white panel. */}
      <header className="grid gap-3 rounded-card bg-card p-6 shadow-card sm:p-7">
        <p className="text-[13px] font-medium text-muted-foreground">
          {p.code} · {p.productLine.name} · {tProjects('stage', { stage: p.stage })}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="page-title">{p.name}</h1>
          <ProjectStatusBadge status={p.status} />
          <HealthBadge health={p.health} title={p.healthReasons.map(reasonText).join('\n')} />
        </div>
        <LaunchDates plannedLaunch={p.plannedLaunch} forecastLaunch={p.forecastLaunch} />
        {p.status === 'on_hold' && p.holdReason && (
          <p className="rounded-xl bg-warning p-3.5 text-sm text-warning-foreground">
            {t('holdReason', { reason: p.holdReason })}
          </p>
        )}
        {p.status === 'dropped' && p.dropReason && (
          <p className="well p-3.5 text-sm">{t('dropReason', { reason: p.dropReason })}</p>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <ProjectActions project={p} onChanged={changed} />
          <AskAiLink pin={{ projectId: id }} />
          <Button size="sm" variant="ghost" onClick={() => setAbout(true)}>
            {t('about')}
          </Button>
        </div>
      </header>

      <Dialog open={about} onOpenChange={setAbout}>
        <DialogContent className="text-sm">
          <DialogTitle className="text-xl font-bold">
            {t('aboutTitle', { code: p.code, name: p.name })}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {p.productLine.name} · {tProjects('stage', { stage: p.stage })} ·{' '}
            {t('startedBy', { name: p.createdBy })}
          </DialogDescription>
          {p.description && <p className="whitespace-pre-line">{p.description}</p>}
          {p.healthReasons.length > 0 && p.health && (
            <div className="grid gap-1">
              <h3 className="group-label">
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

        <TabsContent value="route" className="mt-6 grid gap-7 lg:grid-cols-[1fr_21rem]">
          <div className="grid content-start gap-6">
            <ProblemMessage error={documents.error} />
            {r.openCorrectiveActions > 0 && (
              <p className="text-sm font-medium">
                {t('corrective', { count: r.openCorrectiveActions })}
              </p>
            )}

            <section className="grid gap-5" aria-label={t('route')}>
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
                    <summary className="surface flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1 px-5 py-4 transition-shadow duration-300 ease-out-soft outline-none group-open:rounded-lg group-open:bg-transparent group-open:px-1 group-open:py-1 group-open:shadow-none hover:shadow-card-hover focus-visible:ring-[3px] focus-visible:ring-ring/30 group-open:hover:shadow-none">
                      <h2 className="section-title">
                        {t('stageHeading', { no: stage.no, name: stage.name })}
                      </h2>
                      <span className="text-[13px] text-muted-foreground">
                        {t('stageProgress', { done: finished, total: steps.length })}
                      </span>
                      <span
                        aria-hidden
                        className="ml-auto text-[13px] font-semibold text-primary group-open:hidden"
                      >
                        {t('show')}
                      </span>
                      <span
                        aria-hidden
                        className="ml-auto hidden text-[13px] font-medium text-muted-foreground group-open:inline"
                      >
                        {t('hide')}
                      </span>
                    </summary>
                    <ul className="mt-3 grid gap-3">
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

          <aside className="grid content-start gap-5">
            <TeamPanel project={p} onChanged={changed} />
            <ProjectMilestones
              project={p}
              stages={r.stages}
              steps={r.steps
                .filter((s) => !['approved', 'done', 'cancelled'].includes(s.status))
                .map((s) => ({ key: s.key, name: s.name, stage: s.stage }))}
              onChanged={changed}
            />
            <details className="surface">
              <summary className="cursor-pointer list-none rounded-2xl px-5 py-4 font-heading text-base font-bold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30">
                {tSources('projectTitle')}
                <span className="font-sans text-sm font-normal text-muted-foreground">
                  {' · '}
                  {
                    (sources.data ?? []).filter(
                      (s) => !s.target.stepKey && !s.target.documentId && !s.target.taskId,
                    ).length
                  }
                </span>
              </summary>
              <div className="border-t px-5 py-4">
                <ProjectSources projectId={id} bare />
              </div>
            </details>
            <details className="surface">
              <summary className="cursor-pointer list-none rounded-2xl px-5 py-4 font-heading text-base font-bold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30">
                {t('activity')}
              </summary>
              <div className="border-t px-5 py-4">
                <ActivityList projectId={id} bare />
              </div>
            </details>
          </aside>
        </TabsContent>
      </Tabs>
      {openDocument && (
        <DocumentBox
          key={openDocument}
          projectId={id}
          documentId={openDocument}
          onClose={() => closeBox('document')}
        />
      )}
      {openDeviation && (
        <DeviationBox
          key={openDeviation}
          projectId={id}
          deviationId={openDeviation}
          onClose={() => closeBox('deviation')}
        />
      )}
    </div>
  );
}
