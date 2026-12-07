'use client';

import { createProject, stepLabel, type EndpointOutput } from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import { PreviewPanel } from '@/components/preview-panel';
import { ProblemMessage } from '@/components/problem-message';
import {
  MilestoneDialog,
  toMilestoneInput,
  type MilestoneDraft,
} from '@/components/project-milestones';
import { selectClass } from '@/components/ui/select-class';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { queryKeys, useMe, useProcess, useProductLines } from '@/lib/queries';

type GoResult = EndpointOutput<typeof createProject>;

export default function NewProjectPage() {
  return (
    <Suspense fallback={null}>
      <NewProject />
    </Suspense>
  );
}

/**
 * Go: the VP turns a concept into a project. Preview first, in a box over the page, then Go from
 * that box (docs/workflow.md#decisions-recorded-at-steps). The starting team is not chosen here: the
 * Head, the line's Lead, the Asst. Manager, R&D Ops and the AEMS expert join by themselves, and the
 * Head or the Lead changes the team on the project's page (P163). An idea the assistant worked out
 * in the Workstation arrives filled in, from the address, to review.
 */
function NewProject() {
  const t = useTranslations('newProject');
  const tM = useTranslations('milestones');
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const productLines = useProductLines();
  const [name, setName] = useState(() => params.get('name') ?? '');
  const [description, setDescription] = useState(() => params.get('description') ?? '');
  const [productLineId, setProductLineId] = useState(() => params.get('productLineId') ?? '');
  const [milestones, setMilestones] = useState<MilestoneDraft[]>([]);
  const [addingMilestone, setAddingMilestone] = useState(false);
  const [preview, setPreview] = useState<GoResult | null>(null);
  const process = useProcess('rnd-route');

  const body = {
    name,
    description,
    productLineId,
    milestones: milestones.map(toMilestoneInput),
  };
  const previewMutation = useMutation({
    mutationFn: () => api(createProject, { query: { preview: 'true' }, body }),
    onSuccess: (res) => setPreview(res),
  });
  const create = useMutation({
    mutationFn: () => api(createProject, { body }),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.projects });
      await queryClient.invalidateQueries({ queryKey: queryKeys.tasks });
      router.push(`/projects/${res.project?.id}`);
    },
  });

  if (!me) return null;
  if (me.role.key !== 'vp') {
    return <p className="p-6 text-sm text-muted-foreground">{t('onlyVp')}</p>;
  }

  const routeSteps = (process.data?.steps ?? []).filter((s) => !s.done_at_go);
  const stepName = (key: string) => routeSteps.find((s) => s.key === key)?.name ?? '';
  const ready = name.trim().length >= 3 && productLineId !== '';

  return (
    <div className="mx-auto grid w-full max-w-2xl gap-6 px-4 pt-8 pb-16 sm:px-8">
      <div>
        <h1 className="page-title">{t('title')}</h1>
        <p className="mt-1.5 text-[15px] text-muted-foreground">{t('intro')}</p>
      </div>

      <form
        className="grid gap-5 rounded-card bg-card p-6 shadow-card sm:p-7"
        onSubmit={(e) => {
          e.preventDefault();
          previewMutation.mutate();
        }}
      >
        <div className="grid gap-2">
          <Label htmlFor="name">{t('name')}</Label>
          <Input
            id="name"
            required
            minLength={3}
            maxLength={120}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="description">{t('description')}</Label>
          <Textarea
            id="description"
            maxLength={2000}
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
            }}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="product-line">{t('productLine')}</Label>
          <select
            id="product-line"
            required
            className={selectClass}
            value={productLineId}
            onChange={(e) => {
              setProductLineId(e.target.value);
            }}
          >
            <option value="" disabled>
              {t('chooseProductLine')}
            </option>
            {(productLines.data ?? []).map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>

        <p className="well p-3.5 text-sm text-muted-foreground">{t('teamNote')}</p>

        <fieldset className="grid gap-2">
          <legend className="text-sm font-medium">{tM('optional')}</legend>
          <p className="text-sm text-muted-foreground">{tM('goHint')}</p>
          {milestones.length > 0 && (
            <ul className="grid gap-2">
              {milestones.map((m, i) => (
                <li
                  key={m.kind === 'step' ? m.stepKey : `own-${i}`}
                  className="well flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-sm"
                >
                  <span className="grid gap-0.5">
                    <span className="font-medium">
                      {m.kind === 'step'
                        ? tM('stepOption', { key: stepLabel(m.stepKey), name: stepName(m.stepKey) })
                        : m.title.trim()}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {m.targetDate ? formatDate(m.targetDate) : tM('noTarget')}
                    </span>
                  </span>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => setMilestones((all) => all.filter((_, j) => j !== i))}
                  >
                    {tM('remove')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="justify-self-start"
            onClick={() => setAddingMilestone(true)}
          >
            {tM('add')}
          </Button>
          <ProblemMessage error={process.error} />
        </fieldset>

        <ProblemMessage error={previewMutation.error} />
        <div className="flex gap-2">
          <Button type="submit" disabled={!ready || previewMutation.isPending}>
            {previewMutation.isPending ? t('previewing') : t('preview')}
          </Button>
        </div>
      </form>

      <MilestoneDialog
        open={addingMilestone}
        onOpenChange={setAddingMilestone}
        stages={process.data?.stages ?? []}
        steps={routeSteps.filter(
          (s) => !milestones.some((m) => m.kind === 'step' && m.stepKey === s.key),
        )}
        onAdd={(draft) => {
          setMilestones((all) => [...all, draft]);
          setAddingMilestone(false);
        }}
      />

      {/* What Go will do, in a box over the form; Go is pressed here (P163). */}
      <Dialog
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open && !create.isPending) {
            setPreview(null);
            create.reset();
          }
        }}
      >
        <DialogContent>
          <DialogTitle className="text-xl font-bold">{t('previewTitle', { name })}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {t('previewDone')}
          </DialogDescription>
          {preview && <PreviewPanel preview={preview.preview} showTeam />}
          <ProblemMessage error={create.error} />
          <div className="flex gap-2">
            <Button disabled={create.isPending} onClick={() => create.mutate()}>
              {create.isPending ? t('creating') : t('create')}
            </Button>
            <Button
              variant="ghost"
              disabled={create.isPending}
              onClick={() => {
                setPreview(null);
                create.reset();
              }}
            >
              {t('back')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
