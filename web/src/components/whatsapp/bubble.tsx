'use client';

import type { WaMessage } from '@coal/shared';
import { ExternalLink, List } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** WhatsApp's own marks, as a phone shows them: *bold*, _italic_ and ~struck out~. */
function marked(line: string): ReactNode[] {
  return line.split(/(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g).map((piece, i) => {
    const inner = piece.slice(1, -1);
    if (/^\*.+\*$/.test(piece)) return <strong key={i}>{inner}</strong>;
    if (/^_.+_$/.test(piece)) return <em key={i}>{inner}</em>;
    if (/^~.+~$/.test(piece)) return <s key={i}>{inner}</s>;
    return <Fragment key={i}>{piece}</Fragment>;
  });
}

export function WaText({ text }: { text: string }) {
  return (
    <p className="text-[14px] leading-snug [overflow-wrap:anywhere] whitespace-pre-wrap">
      {text.split('\n').map((line, i) => (
        <Fragment key={i}>
          {i > 0 && '\n'}
          {marked(line)}
        </Fragment>
      ))}
    </p>
  );
}

const BUTTON =
  'flex min-h-9 w-full items-center justify-center gap-1.5 bg-card px-3 py-2 text-center text-[14px] font-medium text-phone-link outline-none first:rounded-t-[4px] last:rounded-b-[10px]';

/**
 * A message of COAL's as WhatsApp shows it: the words in a bubble and its buttons under it. With
 * no `onTap` it is only looked at, as in the admin's preview.
 */
export function WaBubble({
  message,
  footer,
  onTap,
  onOpenList,
  onOpenLink,
}: {
  message: WaMessage;
  footer?: ReactNode;
  onTap?: (buttonId: string) => void;
  onOpenList?: () => void;
  onOpenLink?: (path: string) => void;
}) {
  const live = onTap !== undefined;
  const button = (key: string, label: ReactNode, onClick?: () => void) =>
    live ? (
      <button
        key={key}
        type="button"
        onClick={onClick}
        className={cn(
          BUTTON,
          'cursor-pointer transition-colors duration-150 hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/30 active:scale-[0.99]',
        )}
      >
        {label}
      </button>
    ) : (
      <span key={key} className={BUTTON}>
        {label}
      </span>
    );
  const buttons =
    message.type === 'buttons'
      ? message.buttons.map((b) => button(b.id, b.title, () => onTap?.(b.id)))
      : message.type === 'list'
        ? [
            button(
              'list',
              <>
                <List aria-hidden className="size-4" />
                {message.button}
              </>,
              onOpenList,
            ),
          ]
        : message.type === 'link'
          ? [
              button(
                'link',
                <>
                  <ExternalLink aria-hidden className="size-4" />
                  {message.button}
                </>,
                () => onOpenLink?.(message.path),
              ),
            ]
          : message.type === 'template'
            ? [button(message.button.id, message.button.title, () => onTap?.(message.button.id))]
            : [];
  return (
    <div className="grid w-fit max-w-[85%] min-w-[12rem] gap-px">
      <div
        className={cn(
          'grid gap-1 rounded-[10px] rounded-tl-[3px] bg-card px-2.5 py-2',
          buttons.length > 0 && 'rounded-b-[4px]',
        )}
      >
        <WaText text={message.body} />
        {footer}
      </div>
      {buttons}
    </div>
  );
}
