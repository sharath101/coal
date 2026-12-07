'use client';

import { putTeam, type ProjectDetail } from '@coal/shared';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { api } from '@/lib/api';
import { usePeople } from '@/lib/queries';

/**
 * The team, and for the Lead or the Head, a way to change it in a box over the page (P163). Every
 * change is recorded. The starting team is not chosen at Go: this is where it changes.
 */
export function TeamPanel({
  project,
  onChanged,
}: {
  project: ProjectDetail;
  onChanged: () => void;
}) {
  const t = useTranslations('project');
  const [editing, setEditing] = useState(false);

  return (
    <section className="surface grid gap-3 p-5">
      <div className="flex items-center justify-between">
        <h2 className="section-title">{t('team')}</h2>
        {project.can.editTeam && (
          <Button size="xs" variant="outline" onClick={() => setEditing(true)}>
            {t('editTeam')}
          </Button>
        )}
      </div>

      {project.team.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('noTeam')}</p>
      ) : (
        <ul className="grid gap-1.5 text-sm">
          {project.team.map((m) => (
            <li key={m.user.id}>
              <span className="font-medium">{m.user.name}</span>{' '}
              <span className="text-muted-foreground">· {m.user.role.name}</span>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">{t('editTeam')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {t('editTeamText')}
          </DialogDescription>
          {/* Inside the box, so it starts from the team as it is each time the box opens. */}
          <TeamForm
            project={project}
            onClose={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              onChanged();
            }}
          />
        </DialogContent>
      </Dialog>
    </section>
  );
}

function TeamForm({
  project,
  onClose,
  onSaved,
}: {
  project: ProjectDetail;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations('project');
  const people = usePeople();
  const [selected, setSelected] = useState<string[]>(() => project.team.map((m) => m.user.id));
  const mutation = useMutation({
    mutationFn: () => api(putTeam, { params: { id: project.id }, body: { userIds: selected } }),
    onSuccess: onSaved,
  });
  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        mutation.mutate();
      }}
    >
      <ul className="well grid max-h-[50vh] gap-1.5 overflow-auto p-3.5 text-sm">
        {(people.data ?? [])
          .filter((p) => p.status === 'active')
          .map((p) => (
            <li key={p.id}>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={selected.includes(p.id)}
                  onChange={() => toggle(p.id)}
                />
                <span className="font-medium">{p.name}</span>
                <span className="text-muted-foreground">· {p.role.name}</span>
              </label>
            </li>
          ))}
      </ul>
      <ProblemMessage error={mutation.error ?? people.error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={mutation.isPending || selected.length === 0}>
          {t('saveTeam')}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t('cancel')}
        </Button>
      </div>
    </form>
  );
}
