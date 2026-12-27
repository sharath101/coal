'use client';

import { MAX_CHAT_FILES, MAX_MESSAGE_LETTERS, RESEARCH_LIMITS, chatFileKind } from '@coal/shared';
import {
  ArrowUp,
  FileText,
  Globe,
  ImageIcon,
  Loader2,
  Paperclip,
  Square,
  Telescope,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { Button } from '@/components/ui/button';
import { formatSize } from '@/lib/format';
import { useSearch } from '@/lib/queries';
import { CHAT_ACCEPT } from '@/lib/upload';
import { cn } from '@/lib/utils';

/** A picture or a document, so a file chip says which. */
export function FileIcon({ name, className }: { name: string; className?: string }) {
  const Icon = chatFileKind(name) === 'image' ? ImageIcon : FileText;
  return <Icon className={cn('size-3.5', className ?? 'text-muted-foreground')} aria-hidden />;
}

/**
 * `/` commands: each starts a message the person finishes, or, for /brief, sends it at once, or, for
 * /research, turns the Research switch on (docs/workstation-and-ai.md#what-the-ai-does).
 */
const COMMANDS = [
  { key: 'status', send: false },
  { key: 'assign', send: false },
  { key: 'idea', send: false },
  { key: 'draft', send: false },
  { key: 'brief', send: true },
  { key: 'research', send: false },
] as const;

/** A switch under the message box: Web, and Research. */
function Switch({
  icon: Icon,
  on,
  label,
  help,
  disabled,
  onChange,
}: {
  icon: LucideIcon;
  on: boolean;
  label: string;
  help: string;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      title={help}
      onClick={() => onChange(!on)}
      className={cn(
        'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-[background-color,color,scale] duration-200 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50',
        on
          ? 'bg-info text-info-foreground hover:bg-info/70'
          : 'text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground',
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      {label}
    </button>
  );
}

const MENTION = /(?:^|\s)@([^\s@]{0,40})$/;
/** The records an @ can find, in the order they are listed: people first, documents last. */
const MENTIONABLE = ['person', 'project', 'document'];

/** What goes into the message for a found record: its code, number or name. */
const mentionText = (title: string) => title.split(' · ')[0] ?? title;

/**
 * Grows the box to show all its lines, up to its CSS `max-height`, and scrolls inside after that.
 * An empty box (after sending) shrinks back to one line.
 */
function fitToText(box: HTMLTextAreaElement) {
  box.style.height = 'auto';
  const max = Number.parseFloat(getComputedStyle(box).maxHeight) || Number.POSITIVE_INFINITY;
  const full = box.scrollHeight + box.offsetHeight - box.clientHeight;
  box.style.height = `${Math.min(full, max)}px`;
  box.style.overflowY = full > max ? 'auto' : 'hidden';
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  onSend: (text: string) => void;
  onStop: () => void;
  replying: boolean;
  /** The assistant is answering in another chat, so nothing can be sent here yet. */
  busy?: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** Files attached to the message about to be sent: documents and pictures. */
  attached: { id: string; name: string }[];
  uploading: boolean;
  onAttach: (files: File[]) => void;
  onDetach: (id: string) => void;
  /** The largest file the chat takes, in bytes, for the paperclip's hint. */
  maxFileBytes: number;
  /** A chat about a design: no `/` commands and no `@`, which are for the work in COAL. */
  plain?: boolean;
  /** The Web switch: whether the assistant may look things up on the web in this chat. Left out where the web can't be reached. */
  web?: { on: boolean; onChange: (on: boolean) => void };
  /** The Research switch: the next message is researched in published papers. Left out for who may not. */
  research?: { on: boolean; onChange: (on: boolean) => void };
}

/** The message box: Enter sends, `/` lists commands, `@` finds people, projects and documents. */
export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  replying,
  busy = false,
  inputRef,
  attached,
  uploading,
  onAttach,
  onDetach,
  maxFileBytes,
  plain = false,
  web,
  research,
}: Props) {
  const t = useTranslations('workstation');
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState('');
  const fileInput = useRef<HTMLInputElement | null>(null);
  const researching = !!research?.on;
  // Never cut by the box itself: a paste that lost its end without a word was answered as if whole.
  const most = researching ? RESEARCH_LIMITS.question : MAX_MESSAGE_LETTERS;
  const over = value.trim().length - most;

  // The box fits its text as it changes, and again when its width changes the wrapping.
  useLayoutEffect(() => {
    if (inputRef.current) fitToText(inputRef.current);
  }, [value, inputRef]);
  useEffect(() => {
    const box = inputRef.current;
    if (!box) return;
    let width = box.clientWidth;
    const observer = new ResizeObserver(() => {
      if (box.clientWidth === width) return;
      width = box.clientWidth;
      fitToText(box);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [inputRef]);

  const slash =
    !plain && value.startsWith('/') && !value.includes(' ') ? value.slice(1).toLowerCase() : null;
  const commands =
    slash === null
      ? []
      : COMMANDS.filter((c) => c.key.startsWith(slash) && (c.key !== 'research' || !!research));
  // A question to research is for the outside world: no person or project belongs in it.
  const mention = plain || researching ? null : MENTION.exec(value.slice(0, caret));
  const found = useSearch(mention && mention[1] && mention[1].length >= 2 ? mention[1] : '');
  const records = mention
    ? (found.data ?? [])
        .filter((r) => MENTIONABLE.includes(r.type))
        .sort((a, b) => MENTIONABLE.indexOf(a.type) - MENTIONABLE.indexOf(b.type))
        .slice(0, 6)
    : [];
  const menu: 'commands' | 'records' | null =
    dismissed === value
      ? null
      : commands.length > 0
        ? 'commands'
        : records.length > 0
          ? 'records'
          : null;
  const count = menu === 'commands' ? commands.length : records.length;

  const focus = () => requestAnimationFrame(() => inputRef.current?.focus());
  const pickCommand = (index: number) => {
    const command = commands[index];
    if (!command) return;
    if (command.key === 'research') {
      onChange('');
      research?.onChange(true);
      focus();
      return;
    }
    const text = t(`commands.${command.key}.text`);
    if (command.send) {
      onChange('');
      onSend(text);
    } else {
      onChange(text);
      setCaret(text.length);
      focus();
    }
  };
  const pickRecord = (index: number) => {
    const record = records[index];
    if (!record || !mention) return;
    const before = value
      .slice(0, caret)
      .replace(MENTION, (all) => `${all.startsWith('@') ? '' : all[0]}`);
    const text = `${before}${mentionText(record.title)} ${value.slice(caret)}`;
    onChange(text);
    setCaret(before.length + mentionText(record.title).length + 1);
    focus();
  };
  const submit = () => {
    const text = value.trim();
    if (!text || over > 0 || replying || busy || uploading) return;
    onChange('');
    onSend(text);
  };

  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (menu && count > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : count - 1)) % count);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        if (menu === 'commands') pickCommand(active);
        else pickRecord(active);
        setActive(0);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setDismissed(value);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="relative">
      {menu && (
        <ul
          role="listbox"
          aria-label={t(menu === 'commands' ? 'commands.title' : 'mention.title')}
          className="absolute right-0 bottom-full left-0 z-10 mb-1 grid gap-0.5 rounded-xl bg-popover p-1 text-sm shadow-float"
        >
          {menu === 'commands'
            ? commands.map((c, i) => (
                <li key={c.key} role="option" aria-selected={i === active}>
                  <button
                    type="button"
                    className={cn(
                      'flex w-full cursor-pointer items-baseline gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors duration-150',
                      i === active ? 'bg-accent' : 'hover:bg-accent/60',
                    )}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pickCommand(i);
                    }}
                  >
                    <span className="font-mono">/{c.key}</span>
                    <span className="text-muted-foreground">{t(`commands.${c.key}.help`)}</span>
                  </button>
                </li>
              ))
            : records.map((r, i) => (
                <li key={`${r.type}-${r.id}`} role="option" aria-selected={i === active}>
                  <button
                    type="button"
                    className={cn(
                      'flex w-full cursor-pointer items-baseline gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors duration-150',
                      i === active ? 'bg-accent' : 'hover:bg-accent/60',
                    )}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pickRecord(i);
                    }}
                  >
                    <span className="truncate">{r.title}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {t(`mention.types.${r.type}`)}
                    </span>
                  </button>
                </li>
              ))}
        </ul>
      )}
      {/* One box: the files, the words, and under them the paperclip, the switches and Send. */}
      <div className="rounded-[20px] border border-input bg-card shadow-[0_2px_12px_-6px_rgb(14_26_43/0.18)] transition-[border-color,box-shadow] duration-200 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/20 hover:border-foreground/30 focus-within:hover:border-ring">
        {(attached.length > 0 || uploading) && (
          <ul className="flex flex-wrap gap-2 px-3 pt-3" aria-label={t('composer.attached')}>
            {attached.map((f) => (
              <li
                key={f.id}
                className="flex animate-pop items-center gap-1.5 rounded-lg bg-background py-1 pr-1 pl-2.5 text-xs"
              >
                <FileIcon name={f.name} />
                <span className="max-w-48 truncate">{f.name}</span>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={t('composer.detach', { name: f.name })}
                  onClick={() => onDetach(f.id)}
                >
                  <X aria-hidden />
                </Button>
              </li>
            ))}
            {uploading && (
              <li className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
                {t('composer.uploading')}
              </li>
            )}
          </ul>
        )}
        <textarea
          ref={inputRef}
          value={value}
          rows={1}
          placeholder={t(
            researching
              ? 'composer.placeholderResearch'
              : plain
                ? 'composer.placeholderPlain'
                : 'composer.placeholder',
          )}
          aria-label={t('composer.label')}
          className="block max-h-[min(18rem,40vh)] min-h-12 w-full resize-none overflow-y-hidden bg-transparent px-4 pt-3.5 pb-1 text-[15px] leading-6 outline-none placeholder:text-muted-foreground"
          onChange={(e) => {
            onChange(e.target.value);
            setCaret(e.target.selectionStart);
            setActive(0);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onPaste={(e) => {
            // A pasted screenshot or file is attached like a chosen one; pasted words stay words.
            const pasted = [...e.clipboardData.files];
            if (pasted.length > 0 && !replying && !uploading && !researching) {
              e.preventDefault();
              onAttach(pasted);
            }
          }}
          onKeyDown={keys}
        />
        {over > 0 && (
          <p role="alert" className="px-4 pb-2 text-sm text-destructive">
            {t(researching ? 'composer.tooLongResearch' : 'composer.tooLong', { over, most })}
          </p>
        )}
        <div className="flex items-center gap-1 px-2 pb-2">
          <input
            ref={fileInput}
            type="file"
            hidden
            multiple
            accept={CHAT_ACCEPT}
            aria-label={t('composer.attach')}
            onChange={(e) => {
              const chosen = [...(e.target.files ?? [])];
              e.target.value = '';
              if (chosen.length > 0) onAttach(chosen);
            }}
          />
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className="rounded-full text-muted-foreground hover:text-foreground"
            disabled={replying || uploading || researching || attached.length >= MAX_CHAT_FILES}
            title={t('composer.attachHelp', {
              limit: formatSize(maxFileBytes),
              count: MAX_CHAT_FILES,
            })}
            onClick={() => fileInput.current?.click()}
          >
            <Paperclip aria-hidden />
            <span className="sr-only">{t('composer.attach')}</span>
          </Button>
          {web && !researching && (
            <Switch
              icon={Globe}
              on={web.on}
              disabled={replying}
              label={t(web.on ? 'composer.webOn' : 'composer.webOff')}
              help={t(web.on ? 'composer.webOnHelp' : 'composer.webOffHelp')}
              onChange={web.onChange}
            />
          )}
          {research && (
            <Switch
              icon={Telescope}
              on={research.on}
              disabled={replying || attached.length > 0 || uploading}
              label={t(research.on ? 'composer.researchOn' : 'composer.researchOff')}
              help={t(research.on ? 'composer.researchOnHelp' : 'composer.researchOffHelp')}
              onChange={(on) => {
                research.onChange(on);
                focus();
              }}
            />
          )}
          <span className="flex-1" />
          {replying ? (
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              className="rounded-full"
              onClick={onStop}
              title={t('composer.stop')}
            >
              <Square aria-hidden />
              <span className="sr-only">{t('composer.stop')}</span>
            </Button>
          ) : (
            <Button
              type="button"
              size="icon-sm"
              className="rounded-full"
              disabled={!value.trim() || over > 0 || uploading || busy}
              onClick={submit}
              title={t('composer.send')}
            >
              <ArrowUp aria-hidden />
              <span className="sr-only">{t('composer.send')}</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
