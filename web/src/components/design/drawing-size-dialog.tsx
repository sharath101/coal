'use client';

import {
  isMarkOf,
  textOf,
  type DrawingPlan,
  type DrawingSize,
  type SizeMark,
  type Tolerance,
} from '@coal/shared';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Kind = 'none' | 'even' | 'uneven';
const KINDS: readonly Kind[] = ['none', 'even', 'uneven'];

const kindOf = (t: Tolerance | undefined): Kind =>
  !t ? 'none' : Math.abs(t.upper + t.lower) < 5e-4 ? 'even' : 'uneven';
const toText = (n: number | undefined) => (n === undefined ? '' : String(n));
/** A number as people type it: with a comma or a point, and a plus or not. */
const toNumber = (typed: string): number =>
  typed.trim() === '' ? NaN : Number(typed.trim().replace(',', '.').replace('−', '-'));

/** How far a size may be off, as it was typed; null when it can't be read. */
function toleranceFrom(kind: Kind, upper: string, lower: string): Tolerance | null | undefined {
  if (kind === 'none') return undefined;
  const high = toNumber(upper);
  if (kind === 'even') return high > 0 ? { upper: high, lower: -high } : null;
  const low = toNumber(lower);
  return Number.isFinite(high) && low < high ? { upper: high, lower: low } : null;
}

/**
 * What the designer says of one size: how far it may be off, and whether QC inspects it. COAL never
 * proposes either (docs/drawings.md#what-the-designer-says).
 */
export function SizeDialog({
  size,
  onSay,
  onClose,
}: {
  size: DrawingSize;
  /** What is said of it now; null for nothing. */
  onSay: (mark: SizeMark | null) => void;
  onClose: () => void;
}) {
  const t = useTranslations('panel.drawing.size');
  const [kind, setKind] = useState(kindOf(size.tolerance));
  const [upper, setUpper] = useState(toText(size.tolerance?.upper));
  const [lower, setLower] = useState(toText(size.tolerance?.lower));
  const [critical, setCritical] = useState(!!size.critical);
  const tolerance = toleranceFrom(kind, upper, lower);
  const plain = textOf({ ...size, tolerance: undefined, critical: undefined });
  const save = () => {
    if (tolerance === null) return;
    const { key, what, value } = size;
    const says = !!tolerance || critical;
    onSay(says ? { key, what, value, ...(tolerance && { tolerance }), ...(critical && { critical }) } : null); // prettier-ignore
    onClose();
  };
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogTitle className="text-xl font-bold">{plain}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t('text')}</DialogDescription>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          {/* The name of a thread is no measure: it can only be critical. */}
          {size.what !== 'words' && (
            <fieldset className="grid gap-2 text-sm">
              <legend className="mb-1 font-semibold">{t('tolerance')}</legend>
              {KINDS.map((k) => (
                <label key={k} className="flex cursor-pointer items-center gap-2">
                  <input
                    type="radio"
                    name="tolerance"
                    className="accent-primary"
                    checked={kind === k}
                    onChange={() => setKind(k)}
                  />
                  {t(k)}
                </label>
              ))}
              {kind !== 'none' && (
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="grid gap-1.5">
                    <Label htmlFor="tolerance-upper">{t(kind === 'even' ? 'by' : 'upper')}</Label>
                    <Input
                      id="tolerance-upper"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder={kind === 'even' ? '0.20' : '+0.05'}
                      value={upper}
                      onChange={(event) => setUpper(event.target.value)}
                    />
                  </div>
                  {kind === 'uneven' && (
                    <div className="grid gap-1.5">
                      <Label htmlFor="tolerance-lower">{t('lower')}</Label>
                      <Input
                        id="tolerance-lower"
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="0.00"
                        value={lower}
                        onChange={(event) => setLower(event.target.value)}
                      />
                    </div>
                  )}
                </div>
              )}
              {tolerance === null && (upper || lower) && (
                <p role="alert" className="text-destructive">
                  {t(kind === 'even' ? 'wrongEven' : 'wrongUneven')}
                </p>
              )}
            </fieldset>
          )}
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="accent-primary"
              checked={critical}
              onChange={(event) => setCritical(event.target.checked)}
            />
            {t('critical')}
          </label>
          <Button type="submit" disabled={tolerance === null}>
            {t('save')}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Every size of the drawing in a list: in SolidWorks' narrow panel they are too small to press in the picture. */
export function SizesDialog({
  plan,
  onPick,
  onClose,
}: {
  plan: DrawingPlan;
  onPick: (size: DrawingSize) => void;
  onClose: () => void;
}) {
  const t = useTranslations('panel.drawing.sizes');
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogTitle className="text-xl font-bold">{t('title')}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t('text')}</DialogDescription>
        <ul className="grid gap-1.5">
          {plan.sizes.map((size) => (
            <li key={size.key}>
              <button
                type="button"
                className="well flex w-full cursor-pointer items-center justify-between gap-3 px-3 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/20"
                onClick={() => onPick(size)}
              >
                <span className="font-medium">{textOf(size)}</span>
                <span className="text-xs text-muted-foreground">
                  {t(`views.${size.ways[0]!.view}`)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

/** The marks with what is said of one size put in, or taken out. */
export const withMark = (
  marks: readonly SizeMark[],
  size: DrawingSize,
  mark: SizeMark | null,
): SizeMark[] => [...marks.filter((m) => !isMarkOf(m, size)), ...(mark ? [mark] : [])];
