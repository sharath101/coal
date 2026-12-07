import { z } from 'zod';
import { defineEndpoint } from '../api/contract';
import { StepKey } from '../process/definition';
import { TASK_FILES_MAX, TASK_KINDS, TASK_STATUSES, TASK_WANTS } from '../rules/tasks';
import { DateOnly, Id, IdParams, PageQuery, Timestamp, pageOf } from './common';
import {
  Person,
  ReturnedFile,
  RoleRef,
  SignOffWait,
  StepRef,
  TaskNote,
  WantedDocument,
} from './projects';

export const Task = z.object({
  id: Id,
  kind: z.enum(TASK_KINDS),
  title: z.string(),
  body: z.string(),
  status: z.enum(TASK_STATUSES),
  stepKey: z.string().nullable(),
  assignee: Person.nullable(),
  /** The role it waits for, until its lead gives it to someone or, with no lead, someone claims it. */
  queueRole: RoleRef.nullable(),
  /** Who hands it out, while it waits to be given to someone (P164). Empty otherwise. */
  assigners: z.array(Person),
  /** When it is due now (a person's new date from a deviation moves it), and whether that has passed. */
  dueOn: DateOnly.nullable(),
  daysLate: z.number().int(),
  /** What the task belongs to, such as a project, for linking. */
  subject: z.object({ type: z.string(), id: Id, label: z.string() }).nullable(),
  /** The product line of the project it belongs to, to divide lists by line; null on no project. */
  productLine: z.object({ id: Id, name: z.string() }).nullable(),
  /** Made by the route for a step: its dates are on the plan, and a late one needs a deviation. */
  onPlan: z.boolean(),
  /**
   * Its status follows its step (open, waiting while with the signer, done when the step is signed
   * off), so it is started and handed in from the step, never by hand. Corrective actions, own
   * tasks, assignments and requests are not like this.
   */
  followsStep: z.boolean(),
  /** A doer's task that is waiting: the signers it waits on. Null otherwise. */
  waitingOn: SignOffWait.nullable(),
  /** Who gave it or asked for it; empty for work the route made. */
  assignedBy: Person.nullable(),
  /** Prepared by the AI in the Workstation, and confirmed by the person who gave it. */
  viaAi: z.boolean(),
  /** A request waits for its assignee to accept or decline it. Empty for anything else. */
  request: z
    .object({
      state: z.enum(['pending', 'accepted', 'declined']),
      declineReason: z.string().nullable(),
    })
    .nullable(),
  /**
   * Given or asked for by someone, not made by the route or for myself: it always has a date, and
   * a late one is finished with a reason (P140).
   */
  given: z.boolean(),
  /** What it asks back: a document (it becomes a source of its step) or entries of a document of its step. */
  wants: z.enum(TASK_WANTS),
  /** The document whose entries it asks for. */
  wantsDocument: WantedDocument.nullable(),
  /** The files it came back with, kept as sources of its step. */
  returned: z.array(ReturnedFile),
  /** What was written as it moved: the note it was finished with, why it was late, why it was reopened. Oldest first. */
  notes: z.array(TaskNote),
  doneAt: Timestamp.nullable(),
  createdAt: Timestamp,
});
export type Task = z.infer<typeof Task>;

export const TasksQuery = PageQuery.extend({
  /**
   * `mine`: assigned to me. `assign`: waiting for me to give to one of my people. `queue`: waiting
   * in the queue of my role, to claim. `sent`: what I gave or asked others for.
   */
  scope: z.enum(['mine', 'assign', 'queue', 'sent']).default('mine'),
  'filter[status]': z.enum(['active', 'closed']).default('active'),
});

export const listTasks = defineEndpoint({
  id: 'tasks.list',
  method: 'GET',
  path: '/tasks',
  summary: 'My tasks, the work waiting for me to assign, or the tasks waiting in my role queue',
  auth: 'session',
  permission: 'tasks.read',
  aiTier: 'read',
  query: TasksQuery,
  response: pageOf(Task),
});

export const getTask = defineEndpoint({
  id: 'tasks.get',
  method: 'GET',
  path: '/tasks/{id}',
  summary: 'One task: mine, one waiting for me to assign, or one waiting for my role',
  auth: 'session',
  permission: 'tasks.readOne',
  aiTier: 'read',
  params: IdParams,
  response: Task,
});

export const updateTask = defineEndpoint({
  id: 'tasks.update',
  method: 'PATCH',
  path: '/tasks/{id}',
  summary:
    'Mark done one of my own tasks, assignments or requests, or a corrective action, with a note and the files it asked for. Given work finished after its date needs `lateReason` (`REASON_NEEDED`). A task is under way from the moment someone has it, so there is no starting it. A task of a step follows its step and is refused (`USE_THE_STEP`)',
  auth: 'session',
  permission: 'tasks.update',
  aiTier: 'auto',
  params: IdParams,
  body: z.object({
    status: z.enum(['done']),
    /** What I found or did, for whoever gave it. */
    note: z.string().trim().max(1000).optional(),
    /** Finished uploads (POST /files/upload-url) the task comes back with: they become sources of its step. */
    fileIds: z.array(Id).max(TASK_FILES_MAX).optional(),
    /** Why it is late: needed when given work is finished after its date. */
    lateReason: z.string().trim().min(3).max(500).optional(),
  }),
  response: Task,
});

export const claimTask = defineEndpoint({
  id: 'tasks.claim',
  method: 'POST',
  path: '/tasks/{id}/claim',
  summary:
    'Claim a task from my role queue: a sign-off, or work of a role with no lead on the org chart. The project team gains me if I am not on it',
  auth: 'session',
  permission: 'tasks.claim',
  aiTier: 'confirm',
  params: IdParams,
  response: Task,
});

export const assignTask = defineEndpoint({
  id: 'tasks.assign',
  method: 'POST',
  path: '/tasks/{id}/assign',
  summary:
    "Give a step's work to one of the people it can go to: the lead of its role, or anyone above them. The project team gains the person if they are not on it",
  auth: 'session',
  permission: 'tasks.assign',
  aiTier: 'confirm',
  params: IdParams,
  body: z.object({ assigneeId: Id }),
  response: Task,
});

/** Someone a task can be given to, with what they have open now, so the lead can judge who has room. */
export const AssignChoice = z.object({
  person: Person,
  /** The title of their position. */
  position: z.string(),
  /** Already on the project's team. */
  onTeam: z.boolean(),
  /** Has the task now. */
  current: z.boolean(),
  /** Their open work, signatures apart (docs/my-team.md#the-measures). */
  now: z.object({
    open: z.number().int(),
    late: z.number().int(),
    dueThisWeek: z.number().int(),
  }),
});
export type AssignChoice = z.infer<typeof AssignChoice>;

export const AssignChoices = z.object({ people: z.array(AssignChoice) });
export type AssignChoices = z.infer<typeof AssignChoices>;

export const listAssignChoices = defineEndpoint({
  id: 'tasks.assignChoices',
  method: 'GET',
  path: '/tasks/{id}/assignees',
  summary: "The people a step's work can be given to, each with their open work",
  auth: 'session',
  permission: 'tasks.assign',
  aiTier: 'none',
  params: IdParams,
  response: AssignChoices,
});

export const CreateTaskBody = z.object({
  title: z.string().trim().min(3).max(200),
  body: z.string().trim().max(2000).default(''),
  /** Who it is for. Left out: me. */
  assigneeId: Id.optional(),
  /** When it is due. Work for someone else always has one. */
  dueOn: DateOnly.optional(),
  /** The project it belongs to, and optionally its step. Only for people who work on the project. */
  projectId: Id.optional(),
  stepKey: StepKey.optional(),
  /**
   * What it asks back, for work given at a step: `document` (the files it comes back with become
   * sources of the step) or `entries` (the person fills entries of `documentCode`, one of the step's documents).
   */
  wants: z.enum(TASK_WANTS).default('nothing'),
  /** The code of the step's document whose entries are asked for (`wants: entries`). */
  documentCode: z.string().trim().min(1).max(60).optional(),
});
export type CreateTaskBody = z.infer<typeof CreateTaskBody>;

export const CreatedTask = z.object({
  saved: z.boolean(),
  /** Its kind says what it became: `own` for myself, `work` when I may assign it to them, otherwise a `request` (docs/roles-and-access.md#assigning-work-and-making-requests). */
  task: Task,
  /** The step it is for, with its name, when it is on one. */
  step: StepRef.nullable(),
  warnings: z.array(z.string()),
});
export type CreatedTask = z.infer<typeof CreatedTask>;

export const createTask = defineEndpoint({
  id: 'tasks.create',
  method: 'POST',
  path: '/tasks',
  summary:
    "Make a task for myself, assign work to someone below me on the ladder, or ask anyone else (a request). Work for someone else needs a due date, and at a step of a project it can ask for a document or for entries of one of the step's documents. With ?preview=true, shows which it would be",
  auth: 'session',
  permission: 'tasks.create',
  // The AI makes the user's own tasks directly; work for anyone else goes on an action card.
  aiTier: 'auto',
  query: z.object({ preview: z.stringbool().default(false) }),
  body: CreateTaskBody,
  response: CreatedTask,
  status: 201,
});

export const reopenTask = defineEndpoint({
  id: 'tasks.reopen',
  method: 'POST',
  path: '/tasks/{id}/reopen',
  summary:
    'Reopen finished work I gave or asked for, with a comment the person sees, and a new due date when the old one has passed',
  auth: 'session',
  permission: 'tasks.reopen',
  aiTier: 'confirm',
  params: IdParams,
  body: z.object({
    comment: z.string().trim().min(3).max(500),
    dueOn: DateOnly.optional(),
  }),
  response: Task,
});

export const acceptTask = defineEndpoint({
  id: 'tasks.accept',
  method: 'POST',
  path: '/tasks/{id}/accept',
  summary: 'Accept a request made of me: it becomes my task',
  auth: 'session',
  permission: 'tasks.answer',
  aiTier: 'confirm',
  params: IdParams,
  response: Task,
});

export const declineTask = defineEndpoint({
  id: 'tasks.decline',
  method: 'POST',
  path: '/tasks/{id}/decline',
  summary: 'Decline a request made of me, with a reason the person who asked will see',
  auth: 'session',
  permission: 'tasks.answer',
  aiTier: 'confirm',
  params: IdParams,
  body: z.object({ reason: z.string().trim().min(3).max(500) }),
  response: Task,
});
