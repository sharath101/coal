import { z } from 'zod';
import { defineEndpoint } from '../api/contract';
import { WaMessage } from '../whatsapp/message';
import { ALERT_TOPICS, WhatsAppSettings } from '../whatsapp/settings';
import { DETAIL_LEVELS } from '../whatsapp/text';
import { DateOnly, Id, Timestamp } from './common';

/**
 * COAL on WhatsApp (docs/whatsapp.md): a person's own linked phone, the admin's settings, and the
 * made-up phone that stands in for WhatsApp until there is a number.
 */

/** How much a person wants: everything their role gets, or only new work and the summaries. */
export const WHATSAPP_CHOICES = ['all', 'fewer'] as const;
export type WhatsAppChoice = (typeof WHATSAPP_CHOICES)[number];

export const MyWhatsApp = z.object({
  /** COAL is set up for WhatsApp here. */
  available: z.boolean(),
  /** No real WhatsApp: the messages go to a made-up phone, a page of COAL. */
  madeUp: z.boolean(),
  /** The number to write to. */
  number: z.string().nullable(),
  detail: z.enum(DETAIL_LEVELS),
  /**
   * `none`: no phone. `code`: a code was made and waits for the phone to send it. `answered`: a
   * phone sent it, and waits for the person to say it is theirs. `linked`.
   */
  state: z.enum(['none', 'code', 'answered', 'linked']),
  /** The phone that is linked, or that sent the code: its last digits, when WhatsApp gives them. */
  phone: z.string().nullable(),
  linkedAt: Timestamp.nullable(),
  choice: z.enum(WHATSAPP_CHOICES),
  /** Nothing is sent before this day. */
  pausedUntil: DateOnly.nullable(),
});
export type MyWhatsApp = z.infer<typeof MyWhatsApp>;

export const getMyWhatsApp = defineEndpoint({
  id: 'whatsapp.me.get',
  method: 'GET',
  path: '/whatsapp/me',
  summary: 'My phone on WhatsApp: whether one is linked, and what it gets',
  auth: 'session',
  permission: 'whatsapp.me',
  aiTier: 'none',
  response: MyWhatsApp,
});

export const startWhatsAppLink = defineEndpoint({
  id: 'whatsapp.link.start',
  method: 'POST',
  path: '/whatsapp/link',
  summary:
    'Make a one-time code for my phone to send. It works once, for ten minutes, and replaces an earlier one',
  auth: 'session',
  permission: 'whatsapp.me',
  aiTier: 'never',
  response: z.object({
    /** The words the phone sends, code included. */
    text: z.string(),
    /** Opens WhatsApp with those words typed. */
    opens: z.string(),
    expiresAt: Timestamp,
  }),
  status: 201,
});

export const confirmWhatsAppLink = defineEndpoint({
  id: 'whatsapp.link.confirm',
  method: 'POST',
  path: '/whatsapp/link/confirm',
  summary: 'Say that the phone which sent my code is mine. From then on it is linked',
  auth: 'session',
  permission: 'whatsapp.me',
  aiTier: 'never',
  response: MyWhatsApp,
});

export const endWhatsAppLink = defineEndpoint({
  id: 'whatsapp.link.end',
  method: 'DELETE',
  path: '/whatsapp/link',
  summary: 'Unlink my phone. Nothing more is sent to it, and it can do nothing in COAL',
  auth: 'session',
  permission: 'whatsapp.me',
  aiTier: 'never',
  response: MyWhatsApp,
});

export const UpdateMyWhatsAppBody = z.object({
  choice: z.enum(WHATSAPP_CHOICES).optional(),
  /** Nothing is sent before this day; null sends again now. */
  pausedUntil: DateOnly.nullable().optional(),
});

export const updateMyWhatsApp = defineEndpoint({
  id: 'whatsapp.me.update',
  method: 'PATCH',
  path: '/whatsapp/me',
  summary: 'Take fewer messages, or pause them until a day',
  auth: 'session',
  permission: 'whatsapp.me',
  aiTier: 'never',
  body: UpdateMyWhatsAppBody,
  response: MyWhatsApp,
});

// The admin's page (docs/whatsapp-messages.md#what-the-admin-sets)

/** A role as the page shows it: numbers of people, never who. */
export const WhatsAppRole = z.object({
  key: z.string(),
  name: z.string(),
  people: z.number().int(),
  linked: z.number().int(),
  /** Of the linked ones, how many paused or asked for fewer. */
  quieter: z.number().int(),
  /** How often each thing happened to one person of the role, on an average working day of the last two weeks. */
  rates: z.partialRecord(z.enum(ALERT_TOPICS), z.number()),
});
export type WhatsAppRole = z.infer<typeof WhatsAppRole>;

export const WhatsAppSetup = z.object({
  available: z.boolean(),
  settings: WhatsAppSettings,
  /** Saved by the admin; before that they are the ones COAL starts with. */
  saved: z.boolean(),
  /** Changes with every save: sent back so that two admins' pages can't overwrite each other. */
  version: z.string(),
  roles: z.array(WhatsAppRole),
});
export type WhatsAppSetup = z.infer<typeof WhatsAppSetup>;

export const getWhatsAppSetup = defineEndpoint({
  id: 'whatsapp.setup.get',
  method: 'GET',
  path: '/whatsapp/setup',
  summary:
    'What each role gets on WhatsApp, with how many people have linked a phone and how often things happen to them, in numbers only',
  auth: 'session',
  permission: 'whatsapp.setup',
  aiTier: 'none',
  response: WhatsAppSetup,
});

export const putWhatsAppSetup = defineEndpoint({
  id: 'whatsapp.setup.put',
  method: 'PUT',
  path: '/whatsapp/setup',
  summary:
    'Set the summaries, the alerts and reminders, the hours and the daily limit. New work is always sent and is not among them. Needs If-Match with the version seen',
  auth: 'session',
  permission: 'whatsapp.setup',
  aiTier: 'never',
  body: WhatsAppSettings,
  response: WhatsAppSetup,
});

// The made-up phone (docs/whatsapp.md#phase-1-build-it)

export const PhoneMessage = z.object({
  id: Id,
  direction: z.enum(['in', 'out']),
  /** What COAL sent; null for what the person sent. */
  message: WaMessage.nullable(),
  /** What the person typed, or the words of the button they pressed. */
  text: z.string().nullable(),
  forwarded: z.boolean(),
  /** The message this one answers. */
  replyTo: Id.nullable(),
  at: Timestamp,
});
export type PhoneMessage = z.infer<typeof PhoneMessage>;

export const Phone = z.object({
  number: z.string(),
  linked: z.boolean(),
  /** COAL is answering now. */
  typing: z.boolean(),
  /** The 24 hours after the person's last message, in which COAL may write freely. */
  windowOpen: z.boolean(),
  /** Oldest first. */
  messages: z.array(PhoneMessage),
});
export type Phone = z.infer<typeof Phone>;

export const getPhone = defineEndpoint({
  id: 'whatsapp.phone.get',
  method: 'GET',
  path: '/whatsapp/phone',
  summary: 'My made-up phone: its chat with COAL. Only where COAL is set to use made-up phones',
  auth: 'session',
  permission: 'whatsapp.phone',
  aiTier: 'none',
  response: Phone,
});

export const PhoneSendBody = z.union([
  z.object({
    text: z.string().trim().min(1).max(4096),
    replyTo: Id.optional(),
    forwarded: z.boolean().default(false),
  }),
  /** A button or a row of a list, by the message it is on. */
  z.object({ tap: z.object({ messageId: Id, buttonId: z.string().min(1).max(256) }) }),
]);
export type PhoneSendBody = z.infer<typeof PhoneSendBody>;

export const sendFromPhone = defineEndpoint({
  id: 'whatsapp.phone.send',
  method: 'POST',
  path: '/whatsapp/phone/messages',
  summary: 'Type a message, or press a button, on my made-up phone. The answer comes on the phone',
  auth: 'session',
  permission: 'whatsapp.phone',
  aiTier: 'never',
  body: PhoneSendBody,
  response: Phone,
  status: 201,
});

export const passTheDay = defineEndpoint({
  id: 'whatsapp.phone.passDay',
  method: 'POST',
  path: '/whatsapp/phone/pass-day',
  summary:
    'Pretend that 24 hours passed since my made-up phone last wrote, to see what COAL may send then',
  auth: 'session',
  permission: 'whatsapp.phone',
  aiTier: 'never',
  response: Phone,
});
