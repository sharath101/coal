import type { DateOnly, DEVIATION_REASONS } from '@coal/shared';
import type { z } from 'zod';

type Reason = (typeof DEVIATION_REASONS)[number];
type Day = z.infer<typeof DateOnly>;

/**
 * What COAL has asked in the chat and waits to hear (docs/whatsapp-messages.md#choices). One at a
 * time: a button of anything else, or "never mind", ends it. The next words typed are its answer.
 */
export type Flow = { at: string } & (
  | { kind: 'decline'; taskId: string }
  | { kind: 'done_note'; taskId: string }
  | { kind: 'done_late'; taskId: string; note?: string }
  | { kind: 'assign_who'; taskId: string }
  | {
      kind: 'give';
      asks: 'who' | 'what' | 'when' | 'yes';
      personId?: string;
      personName?: string;
      title?: string;
      dueOn?: Day;
    }
  | {
      kind: 'late';
      taskId: string;
      asks: 'cause_who' | 'cause_party' | 'text' | 'when' | 'yes';
      reason: Reason;
      causeUserId?: string;
      causeName?: string;
      causeParty?: string;
      text?: string;
      newDate?: Day;
    }
  | { kind: 'card'; proposalId: string; asks: 'who' | 'when' | 'words' }
  | { kind: 'find_project' }
);
