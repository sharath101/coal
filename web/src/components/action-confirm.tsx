'use client';

import type { Preview } from '@coal/shared';
import type { ReactNode } from 'react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { PreviewPanel } from '@/components/preview-panel';
import { SigningNotice } from '@/components/signing-preview';

/**
 * The yes-or-no after a workflow action's preview: what it says it will do (the steps that move,
 * the tasks and who gets them, the warnings) and a button that does it. The action is not run
 * until the person presses it. `signs`: the click is a signature, so the placeholder notice shows.
 * Shown while mounted, as the same modal box as `ConfirmDialog` (P133); closing it is `onCancel`.
 */
export function ActionConfirm({
  title,
  text,
  confirmLabel,
  preview,
  signs = false,
  busy,
  error,
  onConfirm,
  onCancel,
  children,
}: {
  title: string;
  text: string;
  confirmLabel: string;
  preview: Preview;
  signs?: boolean;
  busy: boolean;
  /** Why the action failed, shown in the box so it can be read without closing it. */
  error?: unknown;
  onConfirm: () => void;
  onCancel: () => void;
  /** Anything else worth reading before the yes, such as the documents handed in. */
  children?: ReactNode;
}) {
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onCancel()}
      title={title}
      text={text}
      confirmLabel={confirmLabel}
      pending={busy}
      error={error}
      onConfirm={onConfirm}
    >
      {children}
      {signs && <SigningNotice />}
      <PreviewPanel preview={preview} />
    </ConfirmDialog>
  );
}
