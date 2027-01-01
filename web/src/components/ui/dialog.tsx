'use client';

import * as React from 'react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { cn } from '@/lib/utils';

const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogClose = DialogPrimitive.Close;
const DialogTitle = DialogPrimitive.Title;
const DialogDescription = DialogPrimitive.Description;

/**
 * `dialog` is a centred box. `panel` is a large panel over the page on a computer and the whole
 * screen on a phone (docs/dashboard.md#widgets). Closed, it gives the focus back to what had it.
 */
function DialogContent({
  className,
  size = 'dialog',
  children,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & { size?: 'dialog' | 'panel' }) {
  // Boxes are opened from code, and not by a Radix trigger, which is all that Radix gives the focus back to: the
  // keyboard would be at the top of the page then.
  const returnTo = React.useRef<HTMLElement | null>(null);
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 animate-fade bg-foreground/40 backdrop-blur-[2px]" />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          'fixed z-50 animate-pop shadow-float outline-none',
          size === 'dialog' &&
            'top-1/2 left-1/2 grid max-h-[90vh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 content-start gap-4 overflow-y-auto rounded-card bg-card p-6',
          size === 'panel' &&
            'inset-0 flex flex-col overflow-hidden bg-background md:inset-4 md:rounded-card lg:inset-x-[5%] lg:inset-y-6',
          className,
        )}
        onOpenAutoFocus={() => {
          const before = document.activeElement;
          returnTo.current =
            before instanceof HTMLElement && before !== document.body ? before : null;
        }}
        onCloseAutoFocus={(event) => {
          const back = returnTo.current;
          if (!back?.isConnected) return;
          event.preventDefault();
          back.focus({ preventScroll: true });
        }}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger };
