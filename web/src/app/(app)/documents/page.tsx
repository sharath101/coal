'use client';

import {
  documentApprovers,
  documentPreparers,
  getTemplateLinks,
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
import { DocumentTypeDialog } from '@/components/document-type-dialog';
import { ProblemMessage } from '@/components/problem-message';
import { Pill } from '@/components/status-badge';
import { TemplateUpload } from '@/components/template-upload';
import { TemplateVersionRow } from '@/components/template-version-row';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useOpenLink } from '@/lib/open-link';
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

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">{t('intro')}</p>
          <p className="max-w-2xl text-sm text-muted-foreground">{t('manageNote')}</p>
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
          <section key={stage.no} className="grid gap-4">
            <h2 className="text-sm font-medium tracking-wide text-muted-foreground uppercase">
              {t('stage', { no: stage.no, name: stage.name })}
            </h2>
            {route.steps
              .filter((s) => s.stage === stage.no && !s.done_at_go)
              .map((step) => {
                const rows = inUse.filter((x) => x.stepKeys.includes(step.key));
                return (
                  <section
                    key={step.key}
                    aria-labelledby={`step-${step.key}`}
                    className="grid gap-3 rounded-xl border p-4"
                  >
                    <div className="grid gap-0.5">
                      <h3 id={`step-${step.key}`} className="text-lg font-semibold">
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
              })}
          </section>
        ))}

      {fixed.length > 0 && (
        <section className="grid gap-1 text-sm">
          <h2 className="text-sm font-medium tracking-wide text-muted-foreground uppercase">
            {t('fixedTitle')}
          </h2>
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
          <h2 className="text-sm font-medium tracking-wide text-muted-foreground uppercase">
            {t('removedTitle')}
          </h2>
          <p className="text-muted-foreground">{t('removedNote')}</p>
          <ul className="grid gap-2">
            {removed.map((type) => (
              <li
                key={type.code}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed p-3"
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

/** One document of a step: what the step asks, its form, and who prepares, reviews and signs it there. */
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
  const tForm = useTranslations('templates');
  const link = useOpenLink();
  const names = (keys: string[]) => keys.map(roleName).join(', ');
  const usesForm = type.kind === 'template';
  const approvers = documentApprovers(type, step.signer);
  const otherSteps = type.stepKeys.filter((key) => key !== step.key).map(stepLabel);
  const active = type.activeTemplate;

  return (
    <li className="grid gap-2 rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{type.name}</span>
          <span className="font-mono text-xs text-muted-foreground">{type.code}</span>
          <Pill tone={type.required ? 'active' : 'neutral'}>
            {t(type.required ? 'required' : 'optional')}
          </Pill>
          {!usesForm ? (
            <Pill tone="neutral">{t('anyFile')}</Pill>
          ) : active ? (
            <Pill tone="good">{t('formApproved', { n: active.version })}</Pill>
          ) : versions.length > 0 ? (
            <Pill tone="waiting">{t('formWaiting')}</Pill>
          ) : (
            <Pill tone="bad">{t('formMissing')}</Pill>
          )}
          {type.sensitivity !== 'normal' && <Pill tone="neutral">{t('needToKnow')}</Pill>}
        </div>
        <span className="flex flex-wrap gap-1">
          {usesForm && active && !manager && (
            <Button
              size="sm"
              variant="ghost"
              disabled={link.pending}
              onClick={() =>
                link.open(
                  async () =>
                    (await api(getTemplateLinks, { params: { id: active.id } })).sample?.url ??
                    null,
                  { pdf: true },
                )
              }
            >
              {t('openForm')}
            </Button>
          )}
          {manager && (
            <>
              <Button size="sm" variant="ghost" onClick={onEdit}>
                {t('edit')}
              </Button>
              <ListSwitch type={type} />
            </>
          )}
        </span>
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
      <ProblemMessage error={link.error} />

      {manager && usesForm && (
        <details className="rounded-lg bg-muted/40 p-3" open={!active}>
          <summary className="cursor-pointer text-sm font-medium">{t('form')}</summary>
          <div className="mt-3 grid gap-3">
            <p className="text-muted-foreground">{t('formHint')}</p>
            {versions.length === 0 ? (
              <p className="text-muted-foreground">{tForm('noVersions')}</p>
            ) : (
              <ul className="grid gap-2">
                {versions.map((template) => (
                  <TemplateVersionRow key={template.id} template={template} />
                ))}
              </ul>
            )}
            <TemplateUpload type={type} />
            <p className="text-xs text-muted-foreground">{tForm('keepsVersion')}</p>
          </div>
        </details>
      )}
    </li>
  );
}
