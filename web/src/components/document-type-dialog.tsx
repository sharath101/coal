'use client';

import {
  createDocumentType,
  stepId,
  stepLabel,
  updateDocumentType,
  type DocumentTypeView,
  type RouteDefinition,
} from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';

interface Draft {
  name: string;
  code: string;
  steps: string[];
  required: boolean;
  usesForm: boolean;
  /** Empty: whoever does the step. */
  /** The ids of the row's taken-off steps it keeps. */
  takenOff: string[];
  preparedBy: string[];
  namesPreparers: boolean;
  /** Empty: nobody reviews it. */
  reviewedBy: string[];
  reviewed: boolean;
}

const draftOf = (type: DocumentTypeView | null): Draft => ({
  name: type?.name ?? '',
  code: type?.code ?? '',
  steps: type?.stepKeys ?? [],
  takenOff: type?.takenOffSteps.map((s) => s.id) ?? [],
  required: type?.required ?? false,
  usesForm: type ? type.kind === 'template' : false,
  preparedBy: type?.preparedBy ?? [],
  namesPreparers: (type?.preparedBy.length ?? 0) > 0,
  reviewedBy: type?.reviewedBy ?? [],
  reviewed: (type?.reviewedBy.length ?? 0) > 0,
});

const toggled = (list: string[], key: string) =>
  list.includes(key) ? list.filter((x) => x !== key) : [...list, key];

/**
 * Adds or changes a row of the Documents page (docs/documents-page.md): its steps, whether a step
 * needs it, whether it needs a template, and who prepares and reviews it. Saving asks
 * first, because every project follows the row from then on.
 */
export function DocumentTypeDialog({
  type,
  route,
  roles,
  roleName,
  onClose,
}: {
  /** The row to change, or null to add one. */
  type: DocumentTypeView | null;
  route: RouteDefinition;
  /** The roles a reviewer or signer can hold. */
  roles: { key: string; name: string }[];
  roleName: (key: string) => string;
  onClose: () => void;
}) {
  const t = useTranslations('documentsPage');
  const tConfirm = useTranslations('confirm.documentType');
  const id = useId();
  const queryClient = useQueryClient();
  const [d, setD] = useState<Draft>(() => draftOf(type));
  const [confirming, setConfirming] = useState(false);
  const set = (patch: Partial<Draft>) => setD((all) => ({ ...all, ...patch }));

  // A step that is finished the moment a project starts never takes a document.
  const steps = route.steps.filter((s) => !s.done_at_go);
  // A step taken off the route stays on a row that had it, until it is unticked here: projects
  // that had started the step still use the row. It is the step itself, by its id: a new step
  // that was given its number is another step.
  const takenOff = (type?.takenOffSteps ?? []).flatMap(
    (off) => (route.retired_steps ?? []).find((s) => stepId(s) === off.id) ?? [],
  );
  // Only the people who do one of the chosen steps can prepare its documents: the route says who works in a step.
  const doers = [
    ...new Set(
      [
        ...steps.filter((s) => d.steps.includes(s.key)),
        ...takenOff.filter((s) => d.takenOff.includes(stepId(s))),
      ].flatMap((s) => s.doers),
    ),
  ];
  const preparedBy = d.namesPreparers ? d.preparedBy.filter((key) => doers.includes(key)) : [];
  const keptOff = takenOff.map(stepId).filter((id) => d.takenOff.includes(id));
  const body = {
    name: d.name.trim(),
    steps: steps.filter((s) => d.steps.includes(s.key)).map((s) => s.key),
    required: d.required,
    usesForm: d.usesForm,
    preparedBy,
    reviewedBy: d.reviewed ? d.reviewedBy : [],
  };

  const save = useMutation({
    mutationFn: () =>
      type
        ? api(updateDocumentType, {
            params: { id: type.id },
            body: { ...body, takenOffSteps: keptOff },
          })
        : api(createDocumentType, { body: { ...body, code: d.code.trim() } }),
    onSuccess: async () => {
      // Every project's steps show the list, so everything that reads it is fetched again.
      await queryClient.invalidateQueries();
      onClose();
    },
    onError: () => setConfirming(false),
  });

  const ready =
    body.name.length >= 3 &&
    body.steps.length + keptOff.length > 0 &&
    (type !== null || /^[A-Z][A-Z0-9_]{1,23}$/.test(d.code.trim()));

  const roleBoxes = (
    options: { key: string; name: string }[],
    selected: string[],
    onToggle: (key: string) => void,
    group: string,
  ) => (
    <div className="flex flex-wrap gap-x-4 gap-y-1 pl-6">
      {options.map((r) => (
        <label key={r.key} className="flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            name={group}
            className="size-4"
            checked={selected.includes(r.key)}
            onChange={() => onToggle(r.key)}
          />
          {r.name}
        </label>
      ))}
    </div>
  );

  const choice = (group: string, checked: boolean, onPick: () => void, label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="radio" name={group} className="size-4" checked={checked} onChange={onPick} />
      {label}
    </label>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogTitle className="text-xl font-bold">
          {type ? t('editTitle', { name: type.name }) : t('addTitle')}
        </DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {t('dialogIntro')}
        </DialogDescription>
        <form
          className="grid gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            save.reset();
            setConfirming(true);
          }}
        >
          <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
            <div className="grid gap-2">
              <Label htmlFor={`${id}-name`}>{t('fieldName')}</Label>
              <Input
                id={`${id}-name`}
                value={d.name}
                maxLength={120}
                onChange={(e) => set({ name: e.target.value })}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`${id}-code`}>{t('fieldCode')}</Label>
              <Input
                id={`${id}-code`}
                value={d.code}
                maxLength={24}
                disabled={type !== null}
                className="font-mono"
                onChange={(e) => set({ code: e.target.value.toUpperCase() })}
              />
            </div>
            {!type && (
              <p className="text-xs text-muted-foreground sm:col-span-2">{t('codeHelp')}</p>
            )}
          </div>

          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">{t('fieldSteps')}</legend>
            <div className="well grid max-h-56 gap-3 overflow-y-auto p-3.5">
              {route.stages.map((stage) => (
                <div key={stage.no} className="grid gap-1">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t('stage', { no: stage.no, name: stage.name })}
                  </p>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {steps
                      .filter((s) => s.stage === stage.no)
                      .map((s) => (
                        <label key={s.key} className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            name="steps"
                            className="size-4"
                            checked={d.steps.includes(s.key)}
                            onChange={() => set({ steps: toggled(d.steps, s.key) })}
                          />
                          {t('step', { step: stepLabel(s.key), name: s.name })}
                        </label>
                      ))}
                  </div>
                </div>
              ))}
              {takenOff.length > 0 && (
                <div className="grid gap-1">
                  <p className="text-xs font-medium text-muted-foreground">{t('takenOffSteps')}</p>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {takenOff.map((s) => (
                      <label key={stepId(s)} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          name="takenOffSteps"
                          className="size-4"
                          checked={d.takenOff.includes(stepId(s))}
                          onChange={() => set({ takenOff: toggled(d.takenOff, stepId(s)) })}
                        />
                        {t('step', { step: stepLabel(s.key), name: s.name })}
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </fieldset>

          <div className="grid gap-2">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4"
                checked={d.required}
                onChange={(e) => set({ required: e.target.checked })}
              />
              {t('fieldRequired')}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4"
                checked={d.usesForm}
                onChange={(e) => set({ usesForm: e.target.checked })}
              />
              {t('fieldUsesForm')}
            </label>
            <p className="pl-6 text-xs text-muted-foreground">{t('usesFormHelp')}</p>
          </div>

          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">{t('fieldPrepares')}</legend>
            {choice(
              `${id}-prepares`,
              !d.namesPreparers,
              () => set({ namesPreparers: false }),
              t('preparesAnyone'),
            )}
            {choice(
              `${id}-prepares`,
              d.namesPreparers,
              () => set({ namesPreparers: true }),
              t('preparesSome'),
            )}
            {d.namesPreparers &&
              (doers.length > 0 ? (
                roleBoxes(
                  doers.map((key) => ({ key, name: roleName(key) })),
                  preparedBy,
                  (key) => set({ preparedBy: toggled(preparedBy, key) }),
                  'preparedBy',
                )
              ) : (
                <p className="pl-6 text-sm text-muted-foreground">{t('preparesPickSteps')}</p>
              ))}
          </fieldset>

          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">{t('fieldReviews')}</legend>
            {choice(
              `${id}-reviews`,
              !d.reviewed,
              () => set({ reviewed: false }),
              t('reviewsNobody'),
            )}
            {choice(`${id}-reviews`, d.reviewed, () => set({ reviewed: true }), t('reviewsSome'))}
            {d.reviewed &&
              roleBoxes(
                roles,
                d.reviewedBy,
                (key) => set({ reviewedBy: toggled(d.reviewedBy, key) }),
                'reviewedBy',
              )}
          </fieldset>

          <ProblemMessage error={save.error} />
          <div className="flex gap-2">
            <Button type="submit" disabled={!ready || save.isPending}>
              {t('save')}
            </Button>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('cancel')}
            </Button>
          </div>
        </form>
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title={tConfirm('saveTitle', { name: body.name })}
          text={tConfirm('saveText')}
          confirmLabel={tConfirm('saveYes')}
          pending={save.isPending}
          onConfirm={() => save.mutate()}
        />
      </DialogContent>
    </Dialog>
  );
}
