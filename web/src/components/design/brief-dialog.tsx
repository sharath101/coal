'use client';

import { updateDesign, type Design, type DesignBrief } from '@coal/shared';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { SizeTable } from '@/components/design/size-table';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { useRefreshDesign } from '@/lib/designs';
import { useRemembered } from '@/lib/remembered';

const LINES = [
  'purpose',
  'fitsWith',
  'startsFrom',
  'keeps',
  'changes',
  'mustNotChange',
  'material',
  'patents',
] as const satisfies readonly (keyof DesignBrief)[];

const toText = (value: string | string[]) => (Array.isArray(value) ? value.join('\n') : value);

/**
 * What the design is for (docs/solidworks.md#the-brief-comes-first). The assistant writes it by
 * asking; here the designer reads and corrects it, with the sizes found of the product it starts from.
 */
export function BriefDialog({ design }: { design: Design }) {
  const t = useTranslations('panel.brief');
  const refresh = useRefreshDesign(design);
  const [open, setOpen] = useState(false);
  // As the sizes that are typed: it is still there after they had to sign in again.
  const [typed, setTyped] = useRemembered<Partial<Record<keyof DesignBrief, string>>>(`brief ${design.id}`, {}); // prettier-ignore
  const save = useMutation({
    mutationFn: () => {
      const brief = Object.fromEntries(
        Object.entries(typed).map(([key, value]) => [
          key,
          Array.isArray(design.brief[key as keyof DesignBrief])
            ? value
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean)
            : value,
        ]),
      );
      return api(updateDesign, { params: { id: design.id }, body: { brief } });
    },
    onSuccess: async () => {
      await refresh();
      setTyped(() => ({}));
      setOpen(false);
    },
  });
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        {t('button')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">{t('title')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {t('text')}
          </DialogDescription>
          {LINES.map((line) => (
            <div key={line} className="grid gap-1.5">
              <Label htmlFor={`brief-${line}`}>{t(`lines.${line}`)}</Label>
              <Textarea
                id={`brief-${line}`}
                rows={2}
                maxLength={Array.isArray(design.brief[line]) ? 6000 : 500}
                readOnly={!design.can.write}
                value={typed[line] ?? toText(design.brief[line])}
                onChange={(event) => setTyped((all) => ({ ...all, [line]: event.target.value }))}
              />
            </div>
          ))}
          {design.found.length > 0 && (
            <section className="grid gap-2">
              <h3 className="section-title">{t('found')}</h3>
              <SizeTable sizes={design.found} />
            </section>
          )}
          <ProblemMessage error={save.error} />
          {design.can.write && (
            <Button
              disabled={Object.keys(typed).length === 0 || save.isPending}
              onClick={() => save.mutate()}
            >
              {t('save')}
            </Button>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
