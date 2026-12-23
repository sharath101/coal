import type { WaMessage } from '@coal/shared';
import type { AppConfig } from '../../core/config';

/** Whom a message goes to: WhatsApp's hidden id for the person, and their number when it gives one. */
export interface WhatsAppPerson {
  waUserId: string;
  phone: string | null;
}

/**
 * What carries messages (docs/whatsapp.md#how-its-built). One interface, so the rest of COAL never
 * knows which it is: the made-up phone now, Meta's Cloud API from Phase 2.
 */
export interface WhatsAppProvider {
  readonly name: 'made_up' | 'meta';
  /** COAL's number, for a person to write to. */
  readonly number: string;
  /** Where a person's phone opens WhatsApp with these words typed. */
  opens(text: string): string;
  /** Hands a message over. Returns WhatsApp's id for it. */
  send(
    to: WhatsAppPerson,
    message: WaMessage,
    options: { id: string; replyTo?: string | null },
  ): Promise<{ externalId: string }>;
  /** Shows that COAL has read a message and is answering it. Best effort. */
  typing?(externalId: string): Promise<void>;
}

/**
 * The made-up phone: nothing leaves COAL. A message is delivered by being kept: the phone's page
 * reads it from COAL's own records (`phone.ts`).
 */
export class MadeUpWhatsApp implements WhatsAppProvider {
  readonly name = 'made_up' as const;
  readonly number = '+91 00000 00000';

  opens(text: string): string {
    return `/phone?say=${encodeURIComponent(text)}`;
  }

  async send(_to: WhatsAppPerson, _message: WaMessage, options: { id: string }) {
    return { externalId: `made-up:${options.id}` };
  }
}

/** A person's made-up phone, by the person: each has one. */
export const madeUpPhoneOf = (userId: string): string => `phone:${userId}`;

export const createWhatsApp = (config: AppConfig): WhatsAppProvider | null =>
  config.whatsapp.mode === 'made_up' ? new MadeUpWhatsApp() : null;
