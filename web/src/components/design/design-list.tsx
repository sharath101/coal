'use client';

import { createDesign } from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { SelfTestDialog } from '@/components/design/self-test-dialog';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { selectClass } from '@/components/ui/select-class';
import { api } from '@/lib/api';
import { designKeys, useDesignProjects, useDesigns } from '@/lib/designs';
import { formatTime } from '@/lib/format';
import { useSolidWorks } from '@/lib/solidworks';

/** Asks only for a name: what the design is for is the first thing the assistant asks. */
function NewDesign({ projectId, onMade }: { projectId: string; onMade: (id: string) => void }) {
  const t = useTranslations('panel.new');
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const make = useMutation({
    mutationFn: () => api(createDesign, { params: { id: projectId }, body: { name } }),
    onSuccess: (design) => {
      void queryClient.invalidateQueries({ queryKey: designKeys.list(projectId) });
      onMade(design.id);
    },
  });
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        {t('button')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">{t('title')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {t('text')}
          </DialogDescription>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              make.mutate();
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="design-name">{t('name')}</Label>
              <Input
                id="design-name"
                value={name}
                maxLength={120}
                placeholder={t('placeholder')}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <ProblemMessage error={make.error} />
            <Button type="submit" disabled={name.trim().length < 2 || make.isPending}>
              {t('start')}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The projects a person works on, and the designs of one of them. */
export function DesignList({
  projectId,
  onProject,
  onOpen,
}: {
  projectId: string | null;
  onProject: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  const t = useTranslations('panel');
  const solidworks = useSolidWorks();
  const projects = useDesignProjects();
  const items = projects.data ?? [];
  const designs = useDesigns(projectId);
  const only = items.length === 1 ? items[0]?.id : undefined;

  // Someone on one project has nothing to choose.
  useEffect(() => {
    if (!projectId && only) onProject(only);
  }, [projectId, only, onProject]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <div className="grid gap-1.5">
        <Label htmlFor="panel-project">{t('project')}</Label>
        <select
          id="panel-project"
          className={selectClass}
          value={projectId ?? ''}
          onChange={(event) => onProject(event.target.value)}
        >
          <option value="" disabled>
            {t('pickProject')}
          </option>
          {items.map((p) => (
            <option key={p.id} value={p.id}>
              {t('projectNamed', { code: p.code, name: p.name })}
            </option>
          ))}
        </select>
      </div>
      {projects.data?.length === 0 && <p className="empty-note">{t('noProjects')}</p>}
      <ProblemMessage error={projects.error ?? designs.error} />
      {designs.data && (
        <>
          <ul className="grid gap-2.5">
            {designs.data.items.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  className="surface-link grid w-full cursor-pointer gap-0.5 p-4 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30"
                  onClick={() => onOpen(d.id)}
                >
                  <span className="truncate font-semibold">{d.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {d.version ? t('saved', { n: d.version }) : t('notSaved')}
                    {' · '}
                    {formatTime(d.updatedAt)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {designs.data.items.length === 0 && <p className="empty-note">{t('none')}</p>}
          {designs.data.can.write && projectId && (
            <NewDesign projectId={projectId} onMade={onOpen} />
          )}
        </>
      )}
      <footer className="mt-auto grid gap-2 pt-4 text-xs text-muted-foreground">
        {solidworks.outdated ? (
          <p className="text-bad-foreground">{t('outdated')}</p>
        ) : solidworks.ready ? (
          <>
            <p>
              {t('connected', {
                solidworks: solidworks.version?.solidworks ?? '',
                addIn: solidworks.version?.addIn ?? '',
              })}
            </p>
            <SelfTestDialog />
          </>
        ) : (
          <p>{t('notInSolidWorks')}</p>
        )}
      </footer>
    </div>
  );
}
