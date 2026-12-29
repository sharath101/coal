'use client';

import {
  bridgeFor,
  buildDifferences,
  DRAWS_FROM,
  SAMPLE_DESIGNS,
  SAMPLE_DRAWING,
  SELF_TEST_DRAWING,
  sizesToBuild,
  solveDesign,
} from '@coal/shared';
import { useMutation } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { askSolidWorks, useSolidWorks } from '@/lib/solidworks';

/**
 * Builds COAL's made-up sample parts in this SolidWorks and holds each to COAL's own build
 * (docs/solidworks.md#working-over-anydesk): one click says whether a new add-in, or a new
 * SolidWorks, can be trusted. The add-in's log is one click away when it can't.
 */
export function SelfTestDialog() {
  const t = useTranslations('panel.test');
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const { bridge } = useSolidWorks();
  // An older add-in is tried on what it knows. Worked out only when the box is opened.
  const samples = useMemo(
    () =>
      (open ? SAMPLE_DESIGNS : []).flatMap((s) => {
        const solved = solveDesign(s.recipe);
        return solved.ok && bridgeFor(solved.steps) <= bridge
          ? [{ ...s, steps: solved.steps }]
          : [];
      }),
    [open, bridge],
  );
  const run = useMutation({
    mutationFn: async () => {
      const { results } = await askSolidWorks('selfTest', {
        parts: samples.map((s) => ({
          key: s.key,
          name: s.name,
          steps: s.steps,
          volumes: s.facts.volumes,
          centres: s.facts.centres ?? [],
          sizes: sizesToBuild(s.recipe.sizes),
        })),
        ...(bridge >= DRAWS_FROM && { drawing: SAMPLE_DRAWING }),
      });
      const parts = samples.map((s) => {
        const r = results.find((x) => x.key === s.key);
        return {
          name: s.name,
          problems: r?.facts ? buildDifferences(s.facts, r.facts) : [r?.error || t('notRun')],
          notes: r?.notes ?? [],
        };
      });
      if (bridge < DRAWS_FROM) return parts;
      // Every size of this drawing can be made, so whatever there is to say of it is a fault.
      const drawing = results.find((x) => x.key === SELF_TEST_DRAWING);
      const wrong = drawing?.error ? [drawing.error] : (drawing?.notes ?? [t('notRun')]);
      return [...parts, { name: t('drawing'), problems: wrong, notes: [] }];
    },
  });
  const log = useMutation({
    mutationFn: async () => {
      const { text } = await askSolidWorks('log', {});
      await navigator.clipboard.writeText(text);
      setCopied(true);
    },
  });
  const wrong = run.data?.filter((r) => r.problems.length > 0).length ?? 0;
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="justify-self-start"
        onClick={() => setOpen(true)}
      >
        {t('button')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">{t('title')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {t('text', { count: samples.length })}
          </DialogDescription>
          {run.data && (
            <>
              <p className="text-sm font-semibold">
                {wrong === 0
                  ? t('allRight', { count: run.data.length })
                  : t('someWrong', { count: wrong })}
              </p>
              <ul className="grid gap-2">
                {run.data.map((r) => (
                  <li key={r.name} className="well grid gap-1 p-3 text-sm">
                    <span className="flex items-center gap-2 font-medium">
                      {r.problems.length === 0 ? (
                        <Check className="size-4 text-good-foreground" aria-label={t('right')} />
                      ) : (
                        <X className="size-4 text-bad-foreground" aria-label={t('wrong')} />
                      )}
                      {r.name}
                    </span>
                    {r.problems.map((p) => (
                      <span key={p} className="text-xs text-bad-foreground">
                        {p}
                      </span>
                    ))}
                    {r.notes.map((note) => (
                      <span key={note} className="text-xs text-muted-foreground">
                        {note}
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
            </>
          )}
          <ProblemMessage error={run.error ?? log.error} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={run.isPending} onClick={() => run.mutate()}>
              {run.isPending ? t('running') : t('run')}
            </Button>
            <Button variant="ghost" disabled={log.isPending} onClick={() => log.mutate()}>
              {copied ? t('copied') : t('copyLog')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
