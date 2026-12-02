/**
 * Work given to someone at a step of a project (docs/roles-and-access.md#tasks-given-at-a-step, P140).
 * Pure rules, shared by the backend, which enforces them, and the website's form.
 */

export const TASK_KINDS = [
  'work',
  'review',
  'sign',
  'decision',
  'corrective_action',
  'request',
  'own',
] as const;
/** A task is under way from the moment someone has it: nobody starts it by hand (P138). */
export const TASK_STATUSES = ['open', 'waiting', 'done', 'declined', 'cancelled'] as const;

/** What a given task asks back: nothing, a document (it becomes a source of the step), or entries of one of the step's documents. */
export const TASK_WANTS = ['nothing', 'document', 'entries'] as const;
export type TaskWants = (typeof TASK_WANTS)[number];

/** What is written on a task as it moves: the note it was finished with, why it was late, why it was reopened. */
export const TASK_NOTE_KINDS = ['done', 'late', 'reopened'] as const;
export type TaskNoteKind = (typeof TASK_NOTE_KINDS)[number];

/** How many files one task can come back with. */
export const TASK_FILES_MAX = 5;

/** Work for someone else always has a date; a note to myself needs none. */
export const needsDueDate = (forSomeoneElse: boolean): boolean => forSomeoneElse;

export interface NewTaskShape {
  wants: TaskWants;
  forSomeoneElse: boolean;
  hasProject: boolean;
  hasStep: boolean;
  hasDocument: boolean;
}

/** Why a new task can't ask for this, in words for the person, or null when it can. */
export function wantsProblem(t: NewTaskShape): { message: string; path: string } | null {
  if (t.wants === 'nothing') {
    return t.hasDocument
      ? {
          message: 'A document is named only when its entries are asked for.',
          path: 'documentCode',
        }
      : null;
  }
  if (!t.forSomeoneElse) {
    return { message: 'Only work for someone else can ask for something back.', path: 'wants' };
  }
  if (!t.hasProject || !t.hasStep) {
    return {
      message: 'Asking for something back needs the project and the step it is for.',
      path: 'stepKey',
    };
  }
  if (t.wants === 'entries' && !t.hasDocument) {
    return { message: 'Say which document the entries are in.', path: 'documentCode' };
  }
  if (t.wants === 'document' && t.hasDocument) {
    return {
      message: 'A document is named only when its entries are asked for.',
      path: 'documentCode',
    };
  }
  return null;
}

/** Is a task past its date today? Dates are `YYYY-MM-DD`, so they compare as text. */
export const isPastDue = (dueOn: string | null, today: string): boolean => !!dueOn && today > dueOn;

/** Finishing given work after its date needs a short reason (P140). */
export const needsLateReason = (
  task: { given: boolean; dueOn: string | null },
  today: string,
): boolean => task.given && isPastDue(task.dueOn, today);

/** Reopening needs a new date when the old one has passed, or there was none. */
export const reopenNeedsDate = (dueOn: string | null, today: string): boolean =>
  !dueOn || today > dueOn;
