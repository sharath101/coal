'use client';

import {
  DRAWS_FROM,
  isCrowded,
  planDrawing,
  type Design,
  type DrawingGap,
  type DrawingLines,
  type DrawingPlan,
} from '@coal/shared';
import { useMutation } from '@tanstack/react-query';
import { ZoomIn, ZoomOut } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { DrawingSheet } from '@/components/design/drawing-sheet';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { api } from '@/lib/api';
import { drawingOfOpenPart, makeDrawing } from '@/lib/designs';
import { useSolidWorks } from '@/lib/solidworks';
import { cn } from '@/lib/utils';

/** The sheet, whole or close up: its texts are small in SolidWorks' narrow panel. */
function Sheet({ plan, lines }: { plan: DrawingPlan; lines: DrawingLines }) {
  const t = useTranslations('panel.drawing');
  const [close, setClose] = useState(false);
  const Zoom = close ? ZoomOut : ZoomIn;
  return (
    <div className="well relative p-2">
      <div className="inlay aspect-[297/210] overflow-auto">
        <DrawingSheet
          plan={plan}
          lines={lines}
          title={t('picture', { n: plan.scale[0], of: plan.scale[1] })}
          className={cn('block', close ? 'w-[250%]' : 'w-full')}
        />
      </div>
      <Button
        size="icon-sm"
        variant="outline"
        className="absolute right-4 bottom-4"
        aria-label={t(close ? 'whole' : 'closer')}
        title={t(close ? 'whole' : 'closer')}
        onClick={() => setClose((was) => !was)}
      >
        <Zoom aria-hidden />
      </Button>
    </div>
  );
}

function useGapWords() {
  const t = useTranslations('panel.drawing.gaps');
  return (gap: DrawingGap): string => {
    if (gap.what === 'hole') return t('hole', { count: gap.count, diameter: gap.diameter });
    if (gap.what === 'overall') return t('overall', { along: gap.along });
    if (gap.what === 'steps' || gap.what === 'blend') return t(gap.what, { count: gap.count });
    return t(gap.what);
  };
}

/** Whether every size is on it, or what the designer still has to add. */
function Said({ plan }: { plan: DrawingPlan }) {
  const t = useTranslations('panel.drawing');
  const words = useGapWords();
  return (
    <div className="grid gap-1 text-sm">
      {plan.proven ? (
        <p className="text-good-foreground">{t('proven')}</p>
      ) : plan.gaps.length === 0 ? (
        <p className="font-semibold">{t('unsure')}</p>
      ) : (
        <>
          <p className="font-semibold">{t('toAdd')}</p>
          <ul className="list-disc pl-5">
            {plan.gaps.map((gap) => (
              <li key={words(gap)}>{words(gap)}</li>
            ))}
          </ul>
        </>
      )}
      {isCrowded(plan) && <p className="text-muted-foreground">{t('crowded')}</p>}
    </div>
  );
}

/**
 * Make drawing: COAL works out the 2D drawing of the part open in SolidWorks and shows it, and one
 * press makes it there. Outside SolidWorks it is the drawing of the last part COAL built, to look at.
 */
export function DrawingButton({ design }: { design: Design }) {
  const t = useTranslations('panel.drawing');
  const solidworks = useSolidWorks();
  const [open, setOpen] = useState(false);
  const canMake = solidworks.bridge >= DRAWS_FROM;
  const { part } = design;
  const look = useMutation({
    mutationFn: () =>
      canMake
        ? drawingOfOpenPart(design)
        : api(planDrawing, { params: { id: design.id }, body: { proposal: part!.number } }),
  });
  const make = useMutation({ mutationFn: (plan: DrawingPlan) => makeDrawing(design, plan) });
  if (!design.can.write || (!canMake && !part)) return null;
  const drawn = look.data;
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setOpen(true);
          make.reset();
          look.mutate();
        }}
      >
        {t('button')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl" {...(look.error && { 'aria-describedby': undefined })}>
          <DialogTitle className="text-xl font-bold">{t('title')}</DialogTitle>
          {!look.error && (
            <DialogDescription className="text-sm text-muted-foreground">
              {t(
                look.isPending
                  ? 'working'
                  : canMake
                    ? 'text'
                    : solidworks.ready
                      ? 'textOlder'
                      : 'textElsewhere',
              )}
            </DialogDescription>
          )}
          {drawn && (
            <>
              <Sheet plan={drawn.plan} lines={drawn.lines} />
              <Said plan={drawn.plan} />
              {make.data ? (
                <div className="well grid gap-1 p-3 text-sm">
                  <p className="font-semibold">
                    {t('made', { sizes: make.data.sizes, of: drawn.plan.sizes.length })}
                  </p>
                  {make.data.notes.map((note) => (
                    <p key={note}>{note}</p>
                  ))}
                  <p className="text-muted-foreground">{t('after')}</p>
                </div>
              ) : canMake ? (
                <Button disabled={make.isPending} onClick={() => make.mutate(drawn.plan)}>
                  {t(make.isPending ? 'making' : 'make')}
                </Button>
              ) : (
                solidworks.ready && <p className="text-sm text-bad-foreground">{t('needsNewer')}</p>
              )}
            </>
          )}
          <ProblemMessage error={look.error ?? make.error} />
        </DialogContent>
      </Dialog>
    </>
  );
}
