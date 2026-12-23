'use client';

import { documentHref, stepLabel } from '@coal/shared';
import {
  DraftingCompass,
  FileText,
  FolderKanban,
  LayoutDashboard,
  ListChecks,
  Route,
  X,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { useDesign } from '@/lib/designs';
import { useDocument, useProject, useProjectRoute, useTask } from '@/lib/queries';
import { pinKind, type Pin, type PinKind } from '@/lib/workstation';

const ICONS: Record<PinKind, LucideIcon> = {
  design: DraftingCompass,
  task: ListChecks,
  document: FileText,
  step: Route,
  project: FolderKanban,
  widget: LayoutDashboard,
};

const linkClass = 'hover:underline';

function ProjectName({ id }: { id: string }) {
  const project = useProject(id);
  return project.data ? (
    <Link href={`/projects/${id}`} className={linkClass}>
      {project.data.code} · {project.data.name}
    </Link>
  ) : null;
}

function TaskName({ id }: { id: string }) {
  const t = useTranslations('workstation.pin');
  const task = useTask(id);
  return (
    <Link href="/tasks" className={linkClass}>
      {task.data?.title ?? t('fallback.task')}
    </Link>
  );
}

function DocumentName({ id, projectId }: { id: string; projectId?: string }) {
  const t = useTranslations('workstation.pin');
  const doc = useDocument(id, null);
  const name = doc.data ? `${doc.data.number} · ${doc.data.title}` : t('fallback.document');
  const project = projectId ?? doc.data?.projectId;
  return project ? (
    <Link href={documentHref(project, id, doc.data?.stepKey)} className={linkClass}>
      {name}
    </Link>
  ) : (
    <span>{name}</span>
  );
}

function StepName({ projectId, stepKey }: { projectId: string; stepKey: string }) {
  const t = useTranslations('workstation.pin');
  const route = useProjectRoute(projectId);
  const step = route.data?.steps.find((s) => s.key === stepKey);
  return (
    <Link href={`/projects/${projectId}`} className={linkClass}>
      {step
        ? t('stepNamed', { label: stepLabel(stepKey), name: step.name })
        : t('step', { label: stepLabel(stepKey) })}
    </Link>
  );
}

function DesignName({ id, projectId }: { id: string; projectId?: string }) {
  const t = useTranslations('workstation.pin');
  const design = useDesign(id);
  return (
    <Link
      href={projectId ? `/panel?project=${projectId}&design=${id}` : `/setup/parts?design=${id}`}
      className={linkClass}
    >
      {design.data?.name ?? t('fallback.design')}
    </Link>
  );
}

function WidgetName({ widgetKey }: { widgetKey: NonNullable<Pin['widgetKey']> }) {
  const t = useTranslations('widgets');
  return (
    <Link href="/dashboard" className={linkClass}>
      {t(`names.${widgetKey}`)}
    </Link>
  );
}

/**
 * What the chat is about, as a box just above the message box: what "Ask AI" was pressed on, by
 * name, and the project it belongs to (docs/workstation-and-ai.md#the-workstation). Before the
 * first message it can be dropped, for a chat about nothing in particular.
 */
export function ContextBox({
  pin,
  onClear,
  intro = false,
}: {
  pin: Pin;
  onClear?: () => void;
  /** A new chat: say that the assistant will look at it. */
  intro?: boolean;
}) {
  const t = useTranslations('workstation.pin');
  const kind = pinKind(pin);
  if (!kind) return null;
  const Icon = ICONS[kind];

  let name: ReactNode = null;
  if (kind === 'design' && pin.designId) {
    name = <DesignName id={pin.designId} {...(pin.projectId && { projectId: pin.projectId })} />;
  }
  if (kind === 'task' && pin.taskId) name = <TaskName id={pin.taskId} />;
  if (kind === 'document' && pin.documentId) {
    name = (
      <DocumentName id={pin.documentId} {...(pin.projectId && { projectId: pin.projectId })} />
    );
  }
  if (kind === 'step' && pin.projectId && pin.stepKey) {
    name = <StepName projectId={pin.projectId} stepKey={pin.stepKey} />;
  }
  if (kind === 'project' && pin.projectId) name = <ProjectName id={pin.projectId} />;
  if (kind === 'widget' && pin.widgetKey) name = <WidgetName widgetKey={pin.widgetKey} />;
  // Where it sits: the project, for something inside one; the Dashboard, for a widget.
  const under =
    kind === 'widget' ? (
      t('onDashboard')
    ) : kind !== 'project' && pin.projectId ? (
      <ProjectName id={pin.projectId} />
    ) : null;

  return (
    <section
      aria-label={t('label')}
      className="flex items-start gap-3 rounded-xl bg-info px-3.5 py-2.5 text-sm"
    >
      <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <p className="text-xs font-medium text-muted-foreground">{t(`asking.${kind}`)}</p>
        <p className="truncate font-medium">{name}</p>
        {under && <p className="truncate text-xs text-muted-foreground">{under}</p>}
        {intro && <p className="text-xs text-muted-foreground">{t('note')}</p>}
      </div>
      {onClear && (
        <Button
          size="icon-xs"
          variant="ghost"
          onClick={onClear}
          aria-label={t('clear')}
          title={t('clear')}
        >
          <X aria-hidden />
        </Button>
      )}
    </section>
  );
}
