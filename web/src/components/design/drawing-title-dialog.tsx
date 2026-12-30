'use client';

import {
  fieldsOn,
  TYPED_FIELDS,
  type DrawingTitle,
  type SheetForm,
  type TypedField,
} from '@coal/shared';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * The title block of the company's sheet: what COAL knows is in it already, and the designer corrects
 * it and types the rest once. Who verified and approved is for those people to write.
 */
export function TitleDialog({
  form,
  own,
  title,
  onSay,
  onClose,
}: {
  form: SheetForm;
  /** What COAL writes by itself. */
  own: DrawingTitle;
  /** What stands there now. */
  title: DrawingTitle;
  /** What is typed that COAL would not have written itself. */
  onSay: (typed: DrawingTitle) => void;
  onClose: () => void;
}) {
  const t = useTranslations('panel.drawing.title_block');
  const [typed, setTyped] = useState<DrawingTitle>(title);
  const there = new Set(fieldsOn(form).map((f) => f.field));
  const fields = TYPED_FIELDS.filter((field) => there.has(field));
  const save = () => {
    const differs = (field: TypedField) =>
      (typed[field] ?? '').trim() !== (own[field] ?? '').trim();
    onSay(
      Object.fromEntries(
        TYPED_FIELDS.filter(differs).map((field) => [field, (typed[field] ?? '').trim()]),
      ),
    );
    onClose();
  };
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-md">
        <DialogTitle className="text-xl font-bold">{t('title')}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t('text')}</DialogDescription>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          {fields.length === 0 && <p className="empty-note">{t('none')}</p>}
          {fields.map((field) => (
            <div key={field} className="grid gap-1.5">
              <Label htmlFor={`title-${field}`}>{t(`fields.${field}`)}</Label>
              <Input
                id={`title-${field}`}
                maxLength={120}
                autoComplete="off"
                value={typed[field] ?? ''}
                onChange={(event) => setTyped((all) => ({ ...all, [field]: event.target.value }))}
              />
            </div>
          ))}
          {fields.length > 0 && <Button type="submit">{t('save')}</Button>}
        </form>
      </DialogContent>
    </Dialog>
  );
}
