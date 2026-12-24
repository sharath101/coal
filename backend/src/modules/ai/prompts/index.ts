import { createHash } from 'node:crypto';
import type { DetailLevel, RouteDefinition } from '@coal/shared';
import { COMPANY_FACTS, routeSummary } from './company';
import { DESIGN_RULES, TEST_PART_RULES } from './design';
import { PLATFORM_RULES } from './platform';
import { RESEARCH_READ_RULES, RESEARCH_RULES } from './research';
import { roleSummary } from './role';
import { OUTSIDE_TEXT_RULES, SAMPLE_RULES } from './template';
import { WEB_CHAT_RULES, WEB_OFF_RULES, webRules } from './web';
import { WHATSAPP_RULES, WHATSAPP_STATUS_RULES } from './whatsapp';
import { WORK_RULES } from './work';
import { DRAFTING_RULES, FORM_RULES, WRITING_RULES } from './writing';

/**
 * A short fingerprint of the fixed instructions: it changes whenever their text does, and is
 * logged with every model request, so a change in behaviour can be traced to a change in words.
 */
export const PROMPT_VERSION = `v1-${createHash('sha256')
  .update(
    PLATFORM_RULES +
      COMPANY_FACTS +
      DRAFTING_RULES +
      FORM_RULES +
      WRITING_RULES +
      WORK_RULES +
      RESEARCH_RULES +
      RESEARCH_READ_RULES +
      webRules(0) +
      WEB_OFF_RULES +
      WEB_CHAT_RULES +
      OUTSIDE_TEXT_RULES +
      SAMPLE_RULES +
      WHATSAPP_RULES +
      WHATSAPP_STATUS_RULES,
  )
  .digest('hex')
  .slice(0, 8)}`;

export interface InstructionInputs {
  /** Today in Indian time, as `2026-11-20`. */
  today: string;
  user: { name: string; roleKey: string; roleName: string; productLine: string | null };
  routes: RouteDefinition[];
  /** The names of each step's documents, from the Documents page, by step key. */
  produces: Map<string, string[]>;
  /** What the chat is pinned to, in words; empty lines are left out. */
  context: string[];
  /** The action cards of this chat that still wait for the person, in words. */
  cards: string[];
  /** A file from outside is in the chat: the rules for reading it, and for making a template from it. */
  hasFile?: boolean;
  /**
   * Filling templates in COAL is switched on: the assistant also drafts from a specification, and
   * makes templates from samples (docs/documents-and-signing.md#parked-filling-templates-in-coal).
   */
  templateFilling?: boolean;
  /**
   * Looking things up on the web (docs/workstation-and-ai.md#looking-things-up-on-the-web): on,
   * switched off by the person in this chat, or not available here.
   */
  web?: 'on' | 'off' | 'unavailable';
  /** Lookups one reply may make. */
  webLookups?: number;
  /** The person may research published papers, and it can be done here. */
  research?: boolean;
  /** The chat used the web in an earlier reply: everything goes on cards. */
  usedWeb?: boolean;
  /** The chat is on WhatsApp, where this much may be shown. */
  whatsapp?: DetailLevel | null;
  /** The chat is about a design, in COAL's panel in SolidWorks (docs/designs.md). */
  design?: boolean;
  /**
   * That design is a part the admin is trying out (P170): the instructions then hold nothing of the
   * route, the roles, the documents or COAL's other work, since the chat has no tool for any of it.
   */
  testPart?: boolean;
}

/** The layers of the AI's instructions, in order (docs/workstation-and-ai.md#how-the-ai-is-told-what-to-do). */
export function buildInstructions(i: InstructionInputs): string {
  const person = [
    `THE PERSON YOU ARE HELPING`,
    `Name: ${i.user.name}. Role: ${i.user.roleName}.${i.user.productLine ? ` Product line: ${i.user.productLine}.` : ''}`,
    `Today is ${i.today} (Indian time).`,
  ].join('\n');
  const pinned =
    i.context.length > 0
      ? `THIS CHAT IS ABOUT\n${i.context.join('\n')}\nUse your tools to look at these; ids are given so you need not search.`
      : '';
  const waiting =
    i.cards.length > 0
      ? `ACTION CARDS WAITING FOR THE PERSON\n${i.cards.join('\n')}\nIf the person asks to change one, use revise_card with its id.`
      : '';
  const web = i.web === 'on' ? webRules(i.webLookups ?? 2) : i.web === 'off' ? WEB_OFF_RULES : '';
  if (i.testPart) {
    return [
      PLATFORM_RULES,
      person,
      pinned,
      web,
      i.usedWeb ? WEB_CHAT_RULES : '',
      i.hasFile ? OUTSIDE_TEXT_RULES : '',
      TEST_PART_RULES,
    ]
      .filter(Boolean)
      .join('\n\n');
  }
  return [
    PLATFORM_RULES,
    COMPANY_FACTS,
    routeSummary(i.routes, i.produces),
    roleSummary(i.user.roleKey, i.user.roleName, i.routes),
    person,
    pinned,
    waiting,
    i.templateFilling ? DRAFTING_RULES : '',
    // Forms and research are COAL's own screens, not a phone's. Only those who may research are told to offer it.
    i.whatsapp ? '' : FORM_RULES,
    i.whatsapp ? '' : WRITING_RULES,
    WORK_RULES,
    i.whatsapp ? '' : i.research ? RESEARCH_RULES : RESEARCH_READ_RULES,
    i.whatsapp ? '' : web,
    i.usedWeb ? WEB_CHAT_RULES : '',
    i.hasFile ? OUTSIDE_TEXT_RULES : '',
    i.hasFile && i.templateFilling ? SAMPLE_RULES : '',
    i.design ? DESIGN_RULES : '',
    // Last, so it settles how the rest is said on a phone.
    i.whatsapp ? WHATSAPP_RULES : '',
    i.whatsapp && i.whatsapp !== 'everything' ? WHATSAPP_STATUS_RULES : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}
