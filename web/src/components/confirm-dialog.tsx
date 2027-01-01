'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

/**
 * "Are you sure?" for a click that changes something others rely on or hands work on. It says what
 * will happen and does it only on a yes. Every confirmation on the website is this box (P107,
 * P133): centred over a dimmed page that can't be clicked, holding the focus until it closes, and
 * Escape or a click on the page behind cancels. Where the API can preview the action, use
 * `ActionConfirm`, which is this box with the preview in it.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  text,
  confirmLabel,
  onConfirm,
  pending = false,
  confirmDisabled = false,
  error,
  destructive = false,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  text: string;
  confirmLabel: string;
  onConfirm: () => void;
  pending?: boolean;
  /** The box asks for a choice first: the yes waits for it. */
  confirmDisabled?: boolean;
  error?: unknown;
  destructive?: boolean;
  children?: ReactNode;
}) {
  const t = useTranslations('confirm');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent role="alertdialog">
        <DialogTitle className="text-xl font-bold">{title}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{text}</DialogDescription>
        {children}
        <ProblemMessage error={error} />
        <div className="flex gap-2">
          <Button
            variant={destructive ? 'destructive' : 'default'}
            disabled={pending || confirmDisabled}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
