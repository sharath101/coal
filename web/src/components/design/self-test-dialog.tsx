'use client';

import { buildDifferences, SAMPLE_DESIGNS, solveDesign } from '@coal/shared';
import { useMutation } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { askSolidWorks } from '@/lib/solidworks';

/**
 * Builds COAL's made-up sample parts in this SolidWorks and holds each to COAL's own build
 * (docs/solidworks.md#working-over-anydesk): one click says whether a new add-in, or a new
 * SolidWorks, can be trusted. The add-in's log is one click away when it can't.
 */
export function SelfTestDialog() {
  const t = useTranslations('panel.test');
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const run = useMutation({
    mutationFn: async () => {
      const parts = SAMPLE_DESIGNS.flatMap((s) => {
        const solved = solveDesign(s.recipe);
        return solved.ok
          ? [{ key: s.key, name: s.name, steps: solved.steps, volumes: s.facts.volumes }]
          : [];
      });
      const { results } = await askSolidWorks('selfTest', { parts });
      return SAMPLE_DESIGNS.map((s) => {
        const r = results.find((x) => x.key === s.key);
        return {
          name: s.name,
          problems: r?.facts ? buildDifferences(s.facts, r.facts) : [r?.error || t('notRun')],
        };
      });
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
            {t('text')}
          </DialogDescription>
          {run.data && (
            <>
              <p className="text-sm font-semibold">
                {wrong === 0 ? t('allRight') : t('someWrong', { count: wrong })}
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
