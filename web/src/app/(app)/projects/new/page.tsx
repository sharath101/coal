'use client';

import { createProject, type EndpointOutput } from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useState } from 'react';
import { PreviewPanel } from '@/components/preview-panel';
import { ProblemMessage } from '@/components/problem-message';
import {
  MilestoneFields,
  draftComplete,
  emptyDraft,
  toMilestoneInput,
  type MilestoneDraft,
} from '@/components/project-milestones';
import { selectClass } from '@/components/ui/select-class';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { queryKeys, useMe, usePeople, useProcess, useProductLines } from '@/lib/queries';

type GoResult = EndpointOutput<typeof createProject>;

export default function NewProjectPage() {
  return (
    <Suspense fallback={null}>
      <NewProject />
    </Suspense>
  );
}

/**
 * Go: the VP turns a concept into a project. Preview first, then create (docs/workflow.md#decisions-recorded-at-steps).
 * An idea the assistant worked out in the Workstation arrives filled in, from the address, to review.
 */
function NewProject() {
  const t = useTranslations('newProject');
  const tM = useTranslations('milestones');
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const productLines = useProductLines();
  const people = usePeople();
  const [name, setName] = useState(() => params.get('name') ?? '');
  const [description, setDescription] = useState(() => params.get('description') ?? '');
  const [productLineId, setProductLineId] = useState(() => params.get('productLineId') ?? '');
  const [team, setTeam] = useState<string[]>(
    () => params.get('team')?.split(',').filter(Boolean) ?? [],
  );
  const [milestones, setMilestones] = useState<MilestoneDraft[]>([]);
  const [preview, setPreview] = useState<GoResult | null>(null);
  const process = useProcess('rnd-route');

  const body = {
    name,
    description,
    productLineId,
    teamUserIds: team,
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

  const changed = () => setPreview(null);
  const toggle = (id: string) => {
    setTeam((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
    changed();
  };
  const setMilestone = (i: number, draft: MilestoneDraft | null) => {
    setMilestones((all) =>
      draft ? all.map((m, j) => (j === i ? draft : m)) : all.filter((_, j) => j !== i),
    );
    changed();
  };
  const routeSteps = (process.data?.steps ?? []).filter((s) => !s.done_at_go);
  const ready = name.trim().length >= 3 && productLineId !== '' && milestones.every(draftComplete);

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
          if (preview) create.mutate();
          else previewMutation.mutate();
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
              changed();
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
              changed();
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
              changed();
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

        <fieldset className="grid gap-2">
          <legend className="text-sm font-medium">{t('team')}</legend>
          <p className="text-sm text-muted-foreground">{t('teamHint')}</p>
          <ul className="well grid max-h-56 gap-1.5 overflow-auto p-3.5 text-sm">
            {(people.data ?? [])
              .filter((p) => p.status === 'active')
              .map((p) => (
                <li key={p.id}>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={team.includes(p.id)}
                      onChange={() => toggle(p.id)}
                    />
                    <span className="font-medium">{p.name}</span>
                    <span className="text-muted-foreground">· {p.role.name}</span>
                  </label>
                </li>
              ))}
          </ul>
        </fieldset>

        <fieldset className="grid gap-2">
          <legend className="text-sm font-medium">{tM('optional')}</legend>
          <p className="text-sm text-muted-foreground">{tM('goHint')}</p>
          {milestones.length > 0 && (
            <ul className="grid gap-2">
              {milestones.map((m, i) => (
                <li key={i} className="well grid gap-2 p-3.5">
                  <MilestoneFields
                    idPrefix={`go-milestone-${i}`}
                    draft={m}
                    onChange={(draft) => setMilestone(i, draft)}
                    stages={process.data?.stages ?? []}
                    steps={routeSteps.filter(
                      (s) =>
                        s.key === m.stepKey ||
                        !milestones.some((o) => o.kind === 'step' && o.stepKey === s.key),
                    )}
                  />
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    className="justify-self-start"
                    onClick={() => setMilestone(i, null)}
                  >
                    {tM('removeDraft')}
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
            onClick={() => {
              setMilestones((all) => [...all, emptyDraft()]);
              changed();
            }}
          >
            {tM('add')}
          </Button>
          <ProblemMessage error={process.error} />
        </fieldset>

        {preview && (
          <div className="grid gap-2">
            <p className="text-sm text-muted-foreground">{t('previewDone')}</p>
            <PreviewPanel preview={preview.preview} showTeam />
          </div>
        )}

        <ProblemMessage error={previewMutation.error ?? create.error ?? people.error} />
        <div className="flex gap-2">
          <Button
            type="submit"
            disabled={!ready || previewMutation.isPending || create.isPending}
            variant={preview ? 'default' : 'outline'}
          >
            {preview
              ? create.isPending
                ? t('creating')
                : t('create')
              : previewMutation.isPending
                ? t('previewing')
                : t('preview')}
          </Button>
        </div>
      </form>
    </div>
  );
}
