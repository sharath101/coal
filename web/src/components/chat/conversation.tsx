'use client';

import {
  ApiError,
  DEFAULT_CHAT_UPLOAD_MB,
  MAX_CHAT_FILES,
  createChat,
  sendFeedback,
  startResearch,
  stopReply,
  type ChatDetail,
  type ChatMessage,
  type Citation,
  type ErrorCode,
  type MessagePart,
  type OpenPart,
} from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Globe, Telescope, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { ActionCard } from '@/components/chat/action-card';
import {
  ActivityLines,
  AssistantMark,
  LiveActivity,
  type LiveStep,
} from '@/components/chat/activity';
import { Composer, FileIcon } from '@/components/chat/composer';
import { ContextBox } from '@/components/chat/context-box';
import { MessageText } from '@/components/chat/message-text';
import { Welcome } from '@/components/chat/welcome';
import { WebLookupView } from '@/components/chat/web-lookup';
import { DraftCard, IdeaCard } from '@/components/chat/writing-cards';
import { ProblemMessage } from '@/components/problem-message';
import { ResearchInChat } from '@/components/research/research-in-chat';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { streamReply } from '@/lib/chat-stream';
import { uploadFile } from '@/lib/upload';
import { queryKeys, useChat, useMe, useMyAiUse } from '@/lib/queries';
import { useRemembered } from '@/lib/remembered';
import { AiUseBlockedNotice } from '@/components/ai-use-meter';
import { pinKind, type Pin } from '@/lib/workstation';
import { canResearch } from '@/lib/roles';
import { cn } from '@/lib/utils';

/** A reply being written: what is known so far. */
interface Live {
  /** The chat the reply belongs to: none until a new chat's first message has made it. */
  chatId: string | null;
  /** Sent from a new chat, and the page has not moved to the chat it made yet. */
  fresh: boolean;
  text: string;
  files: { id: string; name: string }[];
  /** Once saved, the person's message is in the chat too: shown once, from here. */
  userId?: string;
  reply: string;
  activity: LiveStep[];
}

const streamError = (code: string, detail: string) =>
  new ApiError({
    type: 'about:blank',
    title: detail,
    status: 502,
    code: code as ErrorCode,
    detail,
  });

/**
 * Thumbs up or down on a reply. A thumbs down opens a small box that asks what was wrong: those
 * words are how a poor answer reaches the people who look after the assistant
 * (docs/ai-issues.md#how-a-report-reaches-the-register). Saying nothing still counts the thumbs down.
 */
function Feedback({ message, chatId }: { message: ChatMessage; chatId: string }) {
  const t = useTranslations('workstation.message');
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [comment, setComment] = useState('');
  const [told, setTold] = useState(false);
  const rate = useMutation({
    mutationFn: (input: { rating: 'up' | 'down'; comment?: string }) =>
      api(sendFeedback, { body: { messageId: message.id, ...input } }),
    onSuccess: (_message, input) => {
      if (input.comment) {
        setTold(true);
        setAsking(false);
        setComment('');
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.chat(chatId) });
    },
  });
  const button = (rating: 'up' | 'down') => {
    const Icon = rating === 'up' ? ThumbsUp : ThumbsDown;
    return (
      <Button
        key={rating}
        size="icon-xs"
        variant="ghost"
        aria-pressed={message.feedback === rating}
        aria-label={t(rating === 'up' ? 'helped' : 'didntHelp')}
        title={t(rating === 'up' ? 'helped' : 'didntHelp')}
        className={cn(message.feedback === rating && 'bg-accent text-foreground')}
        onClick={() => {
          rate.mutate({ rating });
          setTold(false);
          setAsking(rating === 'down');
        }}
      >
        <Icon aria-hidden />
      </Button>
    );
  };
  return (
    <span className="flex items-center gap-0.5">
      {button('up')}
      <Popover open={asking} onOpenChange={setAsking}>
        <PopoverAnchor asChild>{button('down')}</PopoverAnchor>
        <PopoverContent align="start" className="grid gap-2 p-3">
          <label htmlFor={`wrong-${message.id}`} className="text-sm font-medium text-foreground">
            {t('whatWasWrong')}
          </label>
          <p className="text-xs text-muted-foreground">{t('whatWasWrongNote')}</p>
          <Textarea
            id={`wrong-${message.id}`}
            value={comment}
            maxLength={1000}
            autoFocus
            placeholder={t('whatWasWrongPlaceholder')}
            onChange={(event) => setComment(event.target.value)}
          />
          <span className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
              {t('skip')}
            </Button>
            <Button
              size="sm"
              disabled={!comment.trim() || rate.isPending}
              onClick={() => rate.mutate({ rating: 'down', comment: comment.trim() })}
            >
              {t('sendReport')}
            </Button>
          </span>
        </PopoverContent>
      </Popover>
      {told && <span className="ml-1">{t('reportSent')}</span>}
    </span>
  );
}

const citationsOf = (message: ChatMessage): Citation[] =>
  message.parts.flatMap((p) => (p.type === 'text' ? p.citations : []));

/** The web pages the chat's answers cited, once each: what a card prepared after a look on the web may rest on. */
const webPagesOf = (messages: ChatMessage[]) => [
  ...new Map(
    messages
      .flatMap(citationsOf)
      .filter((c) => c.type === 'web')
      .map((c) => [c.link, { url: c.link, title: c.label }]),
  ).values(),
];

function AssistantMessage({
  message,
  chat,
  webPages,
  selected,
  onSelect,
  onAskChange,
  onPick,
  onResearch,
}: {
  message: ChatMessage;
  chat: ChatDetail;
  webPages: { url: string; title: string }[];
  selected: boolean;
  onSelect: () => void;
  onAskChange: (title: string) => void;
  /** Sends an offered answer as mine; left out once the question was answered. */
  onPick?: (answer: string, research: boolean) => void;
  /** Puts a question in the box with the Research switch on; left out for who may not research. */
  onResearch?: (question: string) => void;
}) {
  const t = useTranslations('workstation.message');
  const tWorkstation = useTranslations('workstation');
  const sources = citationsOf(message);
  // COAL's own words about a research, not an answer of the assistant to rate.
  const ofResearch = message.parts.some(
    (p) => p.type === 'research' || (p.type === 'choices' && p.research),
  );
  return (
    <article className="flex gap-3" aria-label={t('assistant')}>
      <AssistantMark />
      <div className="grid min-w-0 flex-1 gap-2.5">
        {message.parts.map((part: MessagePart, i) => {
          if (part.type === 'activity') return <ActivityLines key={i} items={part.items} />;
          if (part.type === 'text') {
            return part.text ? (
              <MessageText
                key={i}
                text={part.text}
                citations={part.citations}
                onSelect={onSelect}
              />
            ) : null;
          }
          if (part.type === 'file') return null;
          if (part.type === 'web') return <WebLookupView key={i} lookup={part} />;
          if (part.type === 'draft') return <DraftCard key={i} draft={part} />;
          if (part.type === 'idea') return <IdeaCard key={i} idea={part} />;
          if (part.type === 'research') {
            return (
              <ResearchInChat
                key={i}
                researchId={part.researchId}
                question={part.question}
                {...(onResearch && { onAskAgain: onResearch })}
              />
            );
          }
          if (part.type === 'research_offer') {
            return onResearch ? (
              <div key={i}>
                <Button
                  size="sm"
                  variant="outline"
                  title={part.question}
                  onClick={() => onResearch(part.question)}
                >
                  <Telescope aria-hidden />
                  {tWorkstation('researchOffer')}
                </Button>
              </div>
            ) : null;
          }
          if (part.type === 'choices') {
            // Once something was said after it, the question is answered: only its words stay.
            return onPick ? (
              <ul key={i} className="flex flex-wrap gap-2" aria-label={t('choices')}>
                {part.options.map((option) => (
                  <li key={option.label}>
                    <Button
                      size="sm"
                      variant="outline"
                      {...(option.detail && { title: option.detail })}
                      className="h-auto min-h-8 py-1.5 text-left whitespace-normal"
                      onClick={() => onPick(option.label, !!part.research)}
                    >
                      {option.label}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null;
          }
          const proposal = chat.proposals.find((p) => p.id === part.proposalId);
          return proposal ? (
            <ActionCard
              key={i}
              proposal={proposal}
              chatId={chat.id}
              onAskChange={onAskChange}
              webPages={webPages}
            />
          ) : null;
        })}
        <footer className="flex items-center gap-3 text-xs text-muted-foreground">
          {message.stopped && <span>{t('stopped')}</span>}
          {!ofResearch && <Feedback message={message} chatId={chat.id} />}
          {sources.length > 0 && (
            <button
              type="button"
              className={cn('underline-offset-2 hover:underline', selected && 'text-foreground')}
              onClick={onSelect}
            >
              {t('sources', { count: sources.length })}
            </button>
          )}
        </footer>
      </div>
    </article>
  );
}

function UserMessage({
  text,
  files = [],
}: {
  text: string;
  files?: { id: string; name: string }[];
}) {
  const t = useTranslations('workstation.message');
  return (
    <article
      className="ml-auto grid max-w-[85%] animate-rise gap-1.5 rounded-[20px] rounded-br-md bg-primary px-4 py-2.5 text-[15px] leading-relaxed text-primary-foreground shadow-button"
      aria-label={t('you')}
    >
      <p className="whitespace-pre-line">{text}</p>
      {files.map((f) => (
        <p key={f.id} className="flex items-center gap-1.5 text-xs opacity-90">
          <FileIcon name={f.name} className="text-primary-foreground" />
          <span className="truncate">{f.name}</span>
        </p>
      ))}
    </article>
  );
}

const textOfUser = (message: ChatMessage) =>
  message.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n\n');
const filesOfUser = (message: ChatMessage) =>
  message.parts.flatMap((p) => (p.type === 'file' ? [{ id: p.fileId, name: p.name }] : []));

interface Props {
  chatId: string | null;
  /** What a new chat is about; once there is a chat, its own context is used. */
  pin: Pin;
  /** Typed into the message box when a new chat opens, for the person to read and send. */
  say?: string;
  onClearPin: () => void;
  onChatCreated: (id: string) => void;
  selectedMessageId: string | null;
  onSelectMessage: (id: string) => void;
  /** Show the sources of the reply picked, on a screen where they are a tab of their own. */
  onShowSources: () => void;
  /** Shown just above the message box, in the panel in SolidWorks. */
  above?: ReactNode;
  /** Something a button beside the chat asks for: sent once, as if the person had written it. */
  ask?: Asked | null;
  /** Called when a reply has ended, whatever it did. */
  onReplied?: () => void;
  /** What is open and selected in SolidWorks, read as each message is sent. */
  openPart?: () => Promise<OpenPart | undefined>;
  /** Beside a design: which version of COAL is in the SolidWorks this is shown in, and 0 in a browser. */
  bridge?: number | undefined;
}

/** What a button beside the chat asks for. A new `n` is a new press, also of the same words. */
export interface Asked {
  n: number;
  text: string;
}

/** What is in the message box: the words, and the files that go with them. */
interface Typed {
  input: string;
  attached: { id: string; name: string }[];
}
const NOTHING: Typed = { input: '', attached: [] };

/** The conversation: messages, the reply as it is written, action cards, and the message box. */
export function Conversation({
  chatId,
  pin,
  say = '',
  onClearPin,
  onChatCreated,
  selectedMessageId,
  onSelectMessage,
  onShowSources,
  above,
  ask = null,
  onReplied,
  openPart,
  bridge,
}: Props) {
  const t = useTranslations('workstation');
  const queryClient = useQueryClient();
  const chat = useChat(chatId);
  const me = useMe();
  // Beside a design, what is in the box outlives this page: it goes to sign in by itself when the session has ended.
  const [unsent, keepUnsent] = useRemembered(`unsent ${pin.designId}`, NOTHING);
  const [input, setInput] = useState(unsent.input || (chatId ? '' : say));
  const [replying, setLive] = useState<Live | null>(null);
  const [error, setError] = useState<unknown>(null);
  // The admin has no bar of their own: they set the limits (docs/ai-use.md).
  const admin = me.data?.role.key === 'admin';
  const aiUse = useMyAiUse(!!me.data && !admin);
  const blocked = !!aiUse.data?.blockedBy;
  const [attached, setAttached] = useState(unsent.attached);
  const [uploading, setUploading] = useState(false);
  // The Web switch: what the person chose in this chat, else what the chat keeps (on in a new chat).
  const [webChoice, setWebChoice] = useState<{ chatId: string | null; on: boolean } | null>(null);
  const webOn =
    webChoice && webChoice.chatId === chatId ? webChoice.on : (chat.data?.webOn ?? true);
  // The Research switch: on for one question, then off by itself (docs/research.md).
  const [researchOn, setResearchOn] = useState(false);
  const mayResearch =
    !!me.data?.features.research &&
    canResearch(me.data.role.key) &&
    !(chat.data?.context ?? pin).designId;
  const researching = researchOn && mayResearch;
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const idRef = useRef<string | null>(chatId);
  const sending = useRef(false);
  // What a button beside the chat asked for while a reply was being made: it goes when that one has ended.
  const asked = useRef<string[]>([]);
  const [waiting, setWaiting] = useState<string[]>([]);
  const wait = (words: string[]) => {
    asked.current = words;
    setWaiting(words);
  };

  const keepTyped = useEffectEvent(() => {
    if (pin.designId) keepUnsent(() => ({ input, attached }));
  });
  useEffect(() => () => keepTyped(), []);

  // Another chat was opened: start clean. (A chat made by sending keeps its words, and a new chat
  // opened with something to say keeps what it was given.) A reply still being made stays with
  // its own chat: it goes on there, and is shown again when the person comes back to it.
  const shown = useRef(chatId);
  const replyingIn = useRef<string | null>(null);
  useEffect(() => {
    idRef.current = chatId;
    const another = shown.current !== chatId;
    shown.current = chatId;
    if (!another) return;
    // The page has moved: a reply sent from a new chat now belongs to the chat it made, only.
    setLive((l) => (l?.fresh ? { ...l, fresh: false } : l));
    const itsOwnChat = sending.current && chatId !== null && chatId === replyingIn.current;
    if (itsOwnChat) return;
    if (!sending.current) setLive(null);
    setError(null);
    setInput('');
    setAttached([]);
    setResearchOn(false);
  }, [chatId]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [
    chat.data?.messages.length,
    replying?.reply,
    replying?.activity.length,
    waiting.length,
    chatId,
  ]);

  const send = async (text: string, research = researching, files = attached) => {
    // One reply at a time: while one is being made, in this chat or another, nothing is sent.
    if (sending.current) return;
    setError(null);
    setAttached((all) => all.filter((f) => !files.includes(f)));
    let id = idRef.current;
    setLive({
      chatId: id,
      fresh: id === null,
      text,
      files,
      reply: '',
      // A question to research is first understood, which takes a few seconds and streams nothing.
      activity: research
        ? [{ id: 'r', tool: 'research', label: t('researchUnderstanding'), state: 'start' }]
        : [],
    });
    replyingIn.current = id;
    const controller = new AbortController();
    abortRef.current = controller;
    sending.current = true;
    let started = false;
    // Whether the person is still looking at the chat this reply belongs to.
    const here = () => idRef.current === id;
    try {
      if (!id) {
        const created = await api(createChat, { body: { context: pin } });
        id = created.id;
        const made = id;
        idRef.current = made;
        replyingIn.current = made;
        setLive((l) => l && { ...l, chatId: made });
        onChatCreated(made);
        void queryClient.invalidateQueries({ queryKey: queryKeys.chats });
      }
      if (research) {
        const { message } = await api(startResearch, { body: { chatId: id, question: text } });
        started = true;
        if (here()) {
          // Off after one question, so the next message is an ordinary one about the report. When
          // COAL asked back, the answer is still the research question.
          setResearchOn(message.parts.some((p) => p.type === 'choices' && p.research));
          onSelectMessage(message.id);
        }
        void queryClient.invalidateQueries({ queryKey: queryKeys.research });
        void queryClient.invalidateQueries({ queryKey: queryKeys.chats });
        return;
      }
      // A message goes even when SolidWorks can't say what is open: the assistant then asks.
      const part = await openPart?.().catch(() => undefined);
      for await (const event of streamReply(
        id,
        text,
        controller.signal,
        files.map((f) => f.id),
        me.data?.features.aiWeb ? webOn : undefined,
        part,
        bridge,
      )) {
        switch (event.type) {
          case 'start':
            started = true;
            setLive((l) => l && { ...l, userId: event.userMessage.id });
            break;
          case 'text':
            setLive((l) => l && { ...l, reply: l.reply + event.delta });
            break;
          case 'activity':
            // A long lookup says what it is doing on its own line: searching, then reading.
            setLive(
              (l) =>
                l && {
                  ...l,
                  activity: l.activity.some((a) => a.id === event.id)
                    ? l.activity.map((a) =>
                        a.id === event.id ? { ...a, state: event.state, label: event.label } : a,
                      )
                    : [
                        ...l.activity,
                        { id: event.id, tool: event.tool, label: event.label, state: event.state },
                      ],
                },
            );
            break;
          case 'card':
          case 'draft':
          case 'idea':
          case 'web':
            void queryClient.invalidateQueries({ queryKey: queryKeys.chat(id) });
            break;
          case 'done':
            if (here()) onSelectMessage(event.message.id);
            break;
          case 'title':
            void queryClient.invalidateQueries({ queryKey: queryKeys.chats });
            break;
          case 'error':
            if (here()) setError(streamError(event.code, event.detail));
            break;
        }
      }
    } catch (e) {
      const stopped = e instanceof ApiError && e.code === 'RESEARCH_STOPPED';
      if (!controller.signal.aborted && !stopped && here()) setError(e);
    } finally {
      // A message that was refused before it was saved goes back into the box, before what was typed since.
      if (!started && here()) {
        setInput((current) => [text, current].filter(Boolean).join('\n\n'));
        setAttached((current) => (current.length > 0 ? current : files));
      }
      if (id) await queryClient.invalidateQueries({ queryKey: queryKeys.chat(id) });
      // What the reply cost moves the bar at the top (docs/ai-use.md#what-people-see).
      void queryClient.invalidateQueries({ queryKey: queryKeys.aiUse });
      sending.current = false;
      replyingIn.current = null;
      abortRef.current = null;
      setLive(null);
      onReplied?.();
      const next = asked.current.join('\n\n');
      wait([]);
      if (next) void send(next, false, []);
    }
  };

  // Also one that was pressed before the chat was there.
  const heard = useRef(0);
  const hear = useEffectEvent((text: string) => {
    // It goes by itself: what is typed in the box or attached to it is another message.
    if (!sending.current) void send(text, false, []);
    // Pressed twice, it is being answered already, or it waits.
    else if (text !== replying?.text && !waiting.includes(text)) wait([...waiting, text]);
  });
  useEffect(() => {
    if (!ask || ask.n === heard.current) return;
    heard.current = ask.n;
    hear(ask.text);
  }, [ask]);

  const stop = () => {
    const id = replyingIn.current ?? idRef.current;
    const controller = abortRef.current;
    if (!id) return;
    // The reply is kept as far as it got; if the server can't be told, closing the stream stops it.
    api(stopReply, { params: { id } }).catch(() => controller?.abort());
  };

  // Documents and pictures are uploaded as outside files, then ride with the next message.
  const maxFileBytes = me.data?.features.chatUploadMaxBytes ?? DEFAULT_CHAT_UPLOAD_MB * 1024 * 1024;
  const attach = async (picked: File[]) => {
    setError(null);
    setUploading(true);
    try {
      // The message takes only so many files; a pick beyond that is left out, not an error.
      for (const file of picked.slice(0, MAX_CHAT_FILES - attached.length)) {
        const stored = await uploadFile(file, 'outside', maxFileBytes);
        setAttached((all) => [...all, { id: stored.id, name: stored.name }]);
        // A sample for a template says what it is for; any other file leaves the words to the person.
        if (me.data?.features.templateFilling && /\.(docx|pdf)$/i.test(stored.name)) {
          setInput((current) => current || t('composer.templateText'));
        }
      }
      requestAnimationFrame(() => inputRef.current?.focus());
    } catch (e) {
      setError(e);
    } finally {
      setUploading(false);
    }
  };

  const askToChange = (title: string) => {
    setInput(t('card.changeText', { title }));
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  /** A question goes into the box with the switch on: the person reads it and sends it, or not. */
  const toResearch = (question: string) => {
    setResearchOn(true);
    setInput(question);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  // The reply being made, where it belongs; in any other chat it is not shown.
  const live = replying && (replying.fresh || replying.chatId === chatId) ? replying : null;
  const busyElsewhere = replying !== null && live === null;
  const messages = (chat.data?.messages ?? []).filter((m) => m.id !== live?.userId);
  const empty = messages.length === 0 && !live;
  // A chat that is still arriving shows nothing; only a chat with nothing said shows the welcome.
  const opening = empty && !!chatId && !chat.data;
  const welcome = empty && !opening;
  const context = chat.data?.context ?? pin;
  const kind = pinKind(context);
  // A chat about something suggests questions about that thing.
  const examples = researching
    ? (['one', 'two', 'three'] as const).map((key) => t(`researchExamples.${key}`))
    : (['one', 'two'] as const).map((key) =>
        kind ? t(`pin.examples.${kind}.${key}`) : t(`examples.${key}`),
      );
  if (!kind && !researching) examples.push(t('examples.three'));
  const webPages = webPagesOf(messages);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {chat.data?.usedWeb && (
        <p className="flex items-center gap-1.5 bg-info/60 px-5 py-2 text-xs text-info-foreground">
          <Globe className="size-3.5" aria-hidden />
          {t('usedWeb')}
        </p>
      )}
      <div
        className={cn(
          // What stands above the message box gives way before this has less than some 150 pixels. Where the page grows with
          // what is said, there is no height to have a share of, and this is as high as that.
          'flex min-h-0 flex-1 basis-[min(9.5rem,100%)] flex-col overflow-y-auto px-4 py-6 sm:px-8',
          // A new chat opens under a faint light from above.
          welcome && 'bg-[radial-gradient(70%_55%_at_50%_0%,rgb(35_70_214/0.07),transparent_70%)]',
        )}
        aria-live="polite"
      >
        {opening ? null : welcome ? (
          <Welcome
            name={(me.data?.name ?? '').trim().split(/\s+/)[0] ?? ''}
            pinned={kind !== null}
            design={kind === 'design'}
            examples={examples}
            onAsk={(example) => void send(example)}
          />
        ) : (
          <div className="mx-auto grid w-full max-w-3xl gap-6">
            {chat.data &&
              messages.map((m) =>
                m.sender === 'user' ? (
                  <UserMessage key={m.id} text={textOfUser(m)} files={filesOfUser(m)} />
                ) : (
                  <AssistantMessage
                    key={m.id}
                    message={m}
                    chat={chat.data}
                    webPages={webPages}
                    selected={m.id === selectedMessageId}
                    onSelect={() => {
                      onSelectMessage(m.id);
                      onShowSources();
                    }}
                    onAskChange={askToChange}
                    {...(m.id === messages.at(-1)?.id &&
                      !live && {
                        onPick: (answer: string, research: boolean) => void send(answer, research),
                      })}
                    {...(mayResearch && { onResearch: toResearch })}
                  />
                ),
              )}
            {live && (
              <>
                <UserMessage text={live.text} files={live.files} />
                <article className="flex gap-3" aria-label={t('message.assistant')}>
                  <AssistantMark active />
                  <div className="grid min-w-0 flex-1 gap-3">
                    <LiveActivity steps={live.activity} writing={!!live.reply} />
                    {live.reply && <MessageText text={live.reply} streaming />}
                  </div>
                </article>
                {waiting.map((text) => (
                  <UserMessage key={text} text={text} />
                ))}
                {waiting.length > 0 && (
                  <p className="text-right text-xs text-muted-foreground">{t('message.waits')}</p>
                )}
              </>
            )}
            <div ref={endRef} />
          </div>
        )}
      </div>
      {above}
      <div className="px-4 pt-1 pb-4 sm:px-8">
        <div className="mx-auto grid max-w-3xl gap-2">
          {/* A used limit says so in place of the box, so its refusal needn't show as an error too. */}
          <ProblemMessage
            error={
              blocked && error instanceof ApiError && error.code === 'AI_BUDGET_REACHED'
                ? null
                : (error ?? chat.error)
            }
            {...(admin && { overrides: { AI_BUDGET_REACHED: t('adminLimit') } })}
          />
          {/* The panel's own heading says which design it is about. */}
          {kind !== 'design' && (
            <ContextBox pin={context} intro={empty} {...(!chatId && { onClear: onClearPin })} />
          )}
          {blocked && !live ? (
            <AiUseBlockedNotice use={aiUse.data!} />
          ) : (
            <Composer
              value={input}
              onChange={setInput}
              onSend={(text) => void send(text)}
              onStop={stop}
              replying={!!live}
              busy={busyElsewhere}
              inputRef={inputRef}
              attached={attached}
              uploading={uploading}
              onAttach={(picked) => void attach(picked)}
              onDetach={(id) => setAttached((all) => all.filter((f) => f.id !== id))}
              maxFileBytes={maxFileBytes}
              plain={kind === 'design'}
              {...(me.data?.features.aiWeb && {
                web: { on: webOn, onChange: (on: boolean) => setWebChoice({ chatId, on }) },
              })}
              {...(mayResearch && {
                research: { on: researching, onChange: setResearchOn },
              })}
            />
          )}
          {!(blocked && !live) && (
            <p className="text-center text-xs text-muted-foreground">
              {busyElsewhere
                ? t('composer.busyElsewhere')
                : t(
                    researching
                      ? 'composer.hintResearch'
                      : kind === 'design'
                        ? 'composer.hintPlain'
                        : 'composer.hint',
                  )}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
