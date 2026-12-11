'use client';

import {
  documentApprovers,
  documentPreparers,
  stepId,
  stepLabel,
  updateDocumentType,
  type DocumentTypeView,
  type StepDefinition,
  type TemplateSummary,
} from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DocumentFormFile } from '@/components/document-form-file';
import { DocumentTypeDialog } from '@/components/document-type-dialog';
import { ProblemMessage } from '@/components/problem-message';
import { Pill } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useDocumentTypes, useMe, useProcess, useRoles, useTemplates } from '@/lib/queries';
import { canManageDocuments } from '@/lib/roles';

/**
 * The Documents page (docs/documents-page.md): the one list of what every R&D project makes, step
 * by step, with whether the step needs it, its form, and who prepares, reviews and signs it.
 * Everyone reads it; the VP and the R&D Head keep it.
 */
export default function DocumentsPage() {
  const t = useTranslations('documentsPage');
  const me = useMe();
  const manager = !!me.data && canManageDocuments(me.data.role.key);
  const types = useDocumentTypes();
  const process = useProcess('rnd-route');
  const roles = useRoles();
  // Drafts and retired forms come back only for the people who keep the list.
  const templates = useTemplates(manager);
  const [editing, setEditing] = useState<DocumentTypeView | 'new' | null>(null);

  const route = process.data;
  const roleList = (roles.data?.roles ?? []).filter((r) => r.key !== 'admin');
  const roleNames = new Map(roleList.map((r) => [r.key, r.name]));
  const roleName = (key: string) =>
    key === 'team' ? t('projectTeam') : (roleNames.get(key) ?? key);
  const names = (keys: string[]) => keys.map(roleName).join(', ');

  const all = types.data ?? [];
  const inUse = all.filter((x) => !x.fixed && !x.retired);
  const removed = all.filter((x) => !x.fixed && x.retired);
  const fixed = all.filter((x) => x.fixed);
  const versionsOf = (code: string): TemplateSummary[] =>
    (templates.data ?? [])
      .filter((x) => x.documentType.code === code)
      .sort((a, b) => b.version - a.version);

  // A step taken off the route keeps its documents here while a row still names it: projects
  // that had already started the step still use them. A row is filed under the step itself, so a
  // new step that was given the same number has none of them.
  const rowsOfTakenOff = (step: StepDefinition) =>
    inUse.filter((x) => x.takenOffSteps.some((off) => off.id === stepId(step)));
  const takenOff = (route?.retired_steps ?? []).filter((step) => rowsOfTakenOff(step).length > 0);

  const stepSection = (step: StepDefinition, rows: DocumentTypeView[]) => {
    // A step taken off and a new step may share a number, so the page tells them apart by id.
    const id = `step-${stepId(step)}`;
    return (
      <section
        key={id}
        aria-labelledby={id}
        className="grid gap-4 rounded-card bg-card p-5 shadow-card sm:p-6"
      >
        <div className="grid gap-0.5">
          <h3 id={id} className="section-title">
            {t('step', { step: stepLabel(step.key), name: step.name })}
          </h3>
          <p className="text-sm text-muted-foreground">
            {step.signer
              ? t('stepPeople', {
                  doers: names(step.doers),
                  signer: roleName(step.signer),
                })
              : t('stepPeopleNoSigner', { doers: names(step.doers) })}
          </p>
        </div>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noDocuments')}</p>
        ) : (
          <ul className="grid gap-2">
            {rows.map((type) => (
              <DocumentRow
                key={type.code}
                type={type}
                step={step}
                manager={manager}
                versions={versionsOf(type.code)}
                roleName={roleName}
                onEdit={() => setEditing(type)}
              />
            ))}
          </ul>
        )}
      </section>
    );
  };

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6 px-4 pt-8 pb-16 sm:px-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="page-title">{t('title')}</h1>
          <p className="mt-1.5 max-w-2xl text-[15px] text-muted-foreground">{t('intro')}</p>
        </div>
        {manager && route && <Button onClick={() => setEditing('new')}>{t('add')}</Button>}
      </div>

      <ProblemMessage error={types.error ?? process.error ?? templates.error} />
      {(types.isPending || process.isPending) && (
        <p className="text-sm text-muted-foreground">{t('loading')}</p>
      )}

      {route &&
        types.isSuccess &&
        route.stages.map((stage) => (
          <section key={stage.no} className="grid gap-4 pt-2">
            <h2 className="section-title">{t('stage', { no: stage.no, name: stage.name })}</h2>
            {route.steps
              .filter((s) => s.stage === stage.no && !s.done_at_go)
              .map((step) =>
                stepSection(
                  step,
                  inUse.filter((x) => x.stepKeys.includes(step.key)),
                ),
              )}
          </section>
        ))}

      {types.isSuccess && takenOff.length > 0 && (
        <section className="grid gap-4 pt-2">
          <div className="grid gap-1">
            <h2 className="section-title">{t('takenOffTitle')}</h2>
            <p className="text-sm text-muted-foreground">{t('takenOffNote')}</p>
          </div>
          {takenOff.map((step) => stepSection(step, rowsOfTakenOff(step)))}
        </section>
      )}

      {fixed.length > 0 && (
        <section className="grid gap-1 text-sm">
          <h2 className="section-title">{t('fixedTitle')}</h2>
          <p className="text-muted-foreground">{t('fixedNote')}</p>
          <ul className="list-disc pl-5">
            {fixed.map((type) => (
              <li key={type.code}>
                {t(type.kind === 'record' ? 'fixedRecord' : 'fixedUpload', { name: type.name })}
              </li>
            ))}
          </ul>
        </section>
      )}

      {manager && removed.length > 0 && (
        <section className="grid gap-2 text-sm">
          <h2 className="section-title">{t('removedTitle')}</h2>
          <p className="text-muted-foreground">{t('removedNote')}</p>
          <ul className="grid gap-2">
            {removed.map((type) => (
              <li
                key={type.code}
                className="surface flex flex-wrap items-center justify-between gap-2 p-4"
              >
                <span>
                  {type.name}{' '}
                  <span className="font-mono text-xs text-muted-foreground">{type.code}</span>
                </span>
                <ListSwitch type={type} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {editing && route && (
        <DocumentTypeDialog
          type={editing === 'new' ? null : editing}
          route={route}
          roles={roleList}
          roleName={roleName}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

/** Takes a row off the list, or puts it back, after asking. */
function ListSwitch({ type }: { type: DocumentTypeView }) {
  const t = useTranslations('documentsPage');
  const tConfirm = useTranslations('confirm.documentType');
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const which = type.retired ? 'putBack' : 'remove';
  const change = useMutation({
    mutationFn: () =>
      api(updateDocumentType, { params: { id: type.id }, body: { retired: !type.retired } }),
    onSuccess: async () => {
      setConfirming(false);
      await queryClient.invalidateQueries();
    },
  });
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        disabled={change.isPending}
        onClick={() => {
          change.reset();
          setConfirming(true);
        }}
      >
        {t(which)}
      </Button>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={tConfirm(`${which}Title`, { name: type.name })}
        text={tConfirm(`${which}Text`)}
        confirmLabel={tConfirm(`${which}Yes`)}
        pending={change.isPending}
        error={change.error}
        destructive={!type.retired}
        onConfirm={() => change.mutate()}
      />
    </>
  );
}

/**
 * One document of a step, kept short: its name, whether the step needs it, who prepares, reviews
 * and signs it there, and its form's file where it has one.
 */
function DocumentRow({
  type,
  step,
  manager,
  versions,
  roleName,
  onEdit,
}: {
  type: DocumentTypeView;
  step: StepDefinition;
  manager: boolean;
  versions: TemplateSummary[];
  roleName: (key: string) => string;
  onEdit: () => void;
}) {
  const t = useTranslations('documentsPage');
  const names = (keys: string[]) => keys.map(roleName).join(', ');
  const approvers = documentApprovers(step.signer);
  const otherSteps = type.stepKeys.filter((key) => key !== step.key).map(stepLabel);

  return (
    <li className="well grid gap-2 p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[15px] font-semibold">{type.name}</span>
          {type.required && <Pill tone="active">{t('required')}</Pill>}
        </div>
        {manager && (
          <span className="flex flex-wrap gap-1">
            <Button size="sm" variant="ghost" onClick={onEdit}>
              {t('edit')}
            </Button>
            <ListSwitch type={type} />
          </span>
        )}
      </div>

      <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-3">
        <div>
          <dt className="text-xs text-muted-foreground">{t('prepares')}</dt>
          <dd>{names(documentPreparers(type.preparedBy, step.doers))}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t('reviews')}</dt>
          <dd>{type.reviewedBy.length > 0 ? names(type.reviewedBy) : t('nobody')}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t('signsOff')}</dt>
          <dd>{approvers.length > 0 ? names(approvers) : t('nobodySigns')}</dd>
        </div>
      </dl>
      {otherSteps.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t('alsoAt', { count: otherSteps.length, steps: otherSteps.join(', ') })}
        </p>
      )}

      {type.kind === 'template' && (
        <DocumentFormFile type={type} versions={versions} manager={manager} />
      )}
    </li>
  );
}
