import { z } from 'zod';
import { defineEndpoint } from '../api/contract';
import { MEASURE_PERIODS } from '../rules/measures';
import { DateOnly, HealthEnum, Id, IdParams } from './common';
import { DEVIATION_REASONS, DeviationCause } from './deviations';
import { Person } from './projects';
import { ProductLine } from './rnd';
import { TASK_KINDS } from '../rules/tasks';
import { Manager, User } from './users';

/**
 * My team (docs/my-team.md): the people below someone on the org chart and how they are doing,
 * and one person's record. The measures are the ones in `rules/measures.ts`.
 */

/** A share with what it is counted from: 9 of 11. */
const Rate = z.object({ n: z.number().int(), of: z.number().int() });

const PeriodMeasures = z.object({
  finished: z.number().int(),
  onTime: Rate,
  lateDays: z.object({ average: z.number(), worst: z.number().int() }).nullable(),
  daysPerTask: z.object({ actual: z.number(), planned: z.number() }).nullable(),
  sentBack: z.object({
    submitted: z.number().int(),
    returned: z.number().int(),
    reopened: z.number().int(),
  }),
  signing: z.object({
    answered: z.number().int(),
    averageDays: z.number().nullable(),
    inWindow: Rate,
  }),
});

const NowMeasures = z.object({
  open: z.number().int(),
  late: z.number().int(),
  oldestLateDays: z.number().int(),
  dueThisWeek: z.number().int(),
  withSigner: z.number().int(),
  signatures: z.object({
    waiting: z.number().int(),
    late: z.number().int(),
    oldestDays: z.number().int(),
  }),
  /** The step work waiting for them to give to one of their people (P164). */
  toAssign: z.object({
    waiting: z.number().int(),
    late: z.number().int(),
    oldestDays: z.number().int(),
  }),
});

export const MeasurePeriodEnum = z.enum(MEASURE_PERIODS);
const Window = z.object({ from: DateOnly, to: DateOnly });

/** Several people's numbers together: pooled, not averaged. */
export const TeamTotals = z.object({
  people: z.number().int(),
  /** How many of them have work that is late now. */
  withLateWork: z.number().int(),
  now: NowMeasures,
  period: PeriodMeasures,
});

export const TeamReport = z.object({
  person: User,
  now: NowMeasures,
  period: PeriodMeasures,
  /** Everyone below them, when they manage people. */
  team: TeamTotals.nullable(),
});
export type TeamReport = z.infer<typeof TeamReport>;

/** Someone below with late work or late signatures, and the line of managers down to them. */
export const TeamAttention = z.object({
  person: User,
  /** The managers between the team's head and this person, top first; empty for a direct report. */
  through: z.array(Person),
  lateTasks: z.number().int(),
  oldestLateDays: z.number().int(),
  lateSignatures: z.number().int(),
});
export type TeamAttention = z.infer<typeof TeamAttention>;

export const OpenSeat = z.object({
  position: z.object({ key: z.string(), title: z.string() }),
  productLine: ProductLine.nullable(),
  open: z.number().int(),
});

export const TeamView = z.object({
  /** Whose team this is. */
  of: User,
  /** From me down to them, both included: the way back up. */
  chain: z.array(Person),
  period: MeasurePeriodEnum,
  window: Window,
  /** Everyone below them together; null when there is nobody. */
  totals: TeamTotals.extend({
    /** The same people over the period just before. */
    previous: PeriodMeasures,
    mostLoaded: z.object({ person: Person, open: z.number().int() }).nullable(),
  }).nullable(),
  /** The people who report to them. */
  members: z.array(TeamReport),
  attention: z.array(TeamAttention),
  openSeats: z.array(OpenSeat),
});
export type TeamView = z.infer<typeof TeamView>;

export const TeamQuery = z.object({
  /** Whose team: me, or someone below me. */
  of: Id.optional(),
  period: MeasurePeriodEnum.default('3m'),
});

export const getMyTeam = defineEndpoint({
  id: 'team.get',
  method: 'GET',
  path: '/team',
  summary:
    'My team: the people who report to me (or to someone below me) and how they are doing, with everyone below pooled',
  auth: 'session',
  permission: 'team.read',
  aiTier: 'none',
  query: TeamQuery,
  response: TeamView,
});

/** One person in a box of the whole chart. */
const ChartPerson = z.object({
  id: Id,
  name: z.string(),
  /** Their own title, where the box holds several positions (the Board). */
  title: z.string().nullable(),
  /** The viewer may open their record: it is their own, or they are below the viewer. */
  opens: z.boolean(),
  me: z.boolean(),
});

/** A box of the whole chart (docs/my-team.md#the-org-chart). */
export const OrgChartBox = z.object({
  /** The position's key, with the product line's id where the box has a seat per line. */
  id: z.string(),
  /** The box above; null at the top. */
  parentId: z.string().nullable(),
  /** The position's title; null for the Board, whose people each keep their own. */
  title: z.string().nullable(),
  productLine: ProductLine.nullable(),
  people: z.array(ChartPerson),
  /** Seats still open; null when the box has no limit. */
  openSeats: z.number().int().nullable(),
  /** Everyone in the boxes under this one. */
  below: z.number().int(),
});
export type OrgChartBox = z.infer<typeof OrgChartBox>;

export const TeamChart = z.object({
  /** The chart from the Board down, top first. */
  boxes: z.array(OrgChartBox),
  /** The departments R&D works with, which are on nobody's chart. */
  outside: z.array(OrgChartBox),
});
export type TeamChart = z.infer<typeof TeamChart>;

export const getTeamChart = defineEndpoint({
  id: 'team.chart',
  method: 'GET',
  path: '/team/chart',
  summary: 'The whole org chart, from the Board down, for the VP and the Board',
  auth: 'session',
  permission: 'team.chart',
  aiTier: 'none',
  response: TeamChart,
});

/** Why finished work was late, as the records say: counted over the late finishes of a period. */
export const LateReasons = z.object({
  /** The person is named as the cause. */
  themselves: z.number().int(),
  someoneElse: z.number().int(),
  /** A person is named, whom the viewer may not see by name. */
  aPerson: z.number().int(),
  /** A role or a department. */
  aRole: z.number().int(),
  /** A vendor, a lab, a surgeon. */
  outside: z.number().int(),
  /** Work given by hand, finished late with a reason. */
  reasonGiven: z.number().int(),
  noReason: z.number().int(),
  /** Of the reasons above, how many someone above confirmed. */
  confirmed: z.number().int(),
});

const MonthOfWork = z.object({
  month: z.string(),
  onTime: z.number().int(),
  late: z.number().int(),
  undated: z.number().int(),
});

export const PersonProject = z.object({
  id: Id,
  code: z.string(),
  name: z.string(),
  health: HealthEnum.nullable(),
  /** They lead the product line of this project. */
  leads: z.boolean(),
});

export const PersonRecord = z.object({
  person: User,
  reportsTo: Manager.nullable(),
  /** From me down to them; just them when it is my own record. */
  chain: z.array(Person),
  isMe: z.boolean(),
  /** People report to them: their team is at `GET /team?of=`. */
  hasTeam: z.boolean(),
  period: MeasurePeriodEnum,
  window: Window,
  previousWindow: Window,
  now: NowMeasures,
  current: PeriodMeasures,
  previous: PeriodMeasures,
  lateReasons: LateReasons,
  months: z.array(MonthOfWork),
  projects: z.array(PersonProject),
});
export type PersonRecord = z.infer<typeof PersonRecord>;

export const PersonQuery = z.object({ period: MeasurePeriodEnum.default('3m') });

export const getTeamPerson = defineEndpoint({
  id: 'team.person',
  method: 'GET',
  path: '/team/people/{id}',
  summary:
    "One person's record: what they finished in a period, on time or late and why, what was sent back, how they sign, and where they stand now. Their own, or anyone above them on the org chart",
  auth: 'session',
  permission: 'team.read',
  aiTier: 'none',
  params: IdParams,
  query: PersonQuery,
  response: PersonRecord,
});

export const WORK_LISTS = [
  'open',
  'late',
  'finished',
  'finishedLate',
  'sentBack',
  'signed',
  'signatures',
] as const;

/** One row behind a number: a task, a signature, or a version that was sent back. */
export const WorkItem = z.object({
  id: z.string(),
  what: z.enum([...TASK_KINDS, 'signature', 'document', 'step_signoff']),
  /** The words of a task; null where the viewer may not read them (`wordsHidden`). */
  title: z.string().nullable(),
  wordsHidden: z.boolean(),
  project: z.object({ id: Id, code: z.string(), name: z.string() }).nullable(),
  stepKey: z.string().nullable(),
  givenBy: Person.nullable(),
  /** When it was asked for or made. */
  askedOn: DateOnly.nullable(),
  /** The first due date: the one the measures count. */
  dueOn: DateOnly.nullable(),
  doneOn: DateOnly.nullable(),
  /** Working days past the due date: until it was done, or until today. */
  daysLate: z.number().int(),
  /** With its signer: handed in, and not late. */
  withSigner: z.boolean(),
  /** A signer sent it back, or whoever gave it reopened it. */
  outcome: z.enum(['returned', 'reopened', 'signed']).nullable(),
  /** The recorded reason of the delay, when there is one. */
  delay: z
    .object({
      reasonCode: z.enum(DEVIATION_REASONS),
      cause: DeviationCause,
      /** The person themself is named as the cause. */
      themselves: z.boolean(),
      confirmed: z.boolean(),
    })
    .nullable(),
  /** The reason written when work given by hand was finished late; only with its words. */
  lateReason: z.string().nullable(),
  link: z.string().nullable(),
});
export type WorkItem = z.infer<typeof WorkItem>;

export const PersonWorkQuery = z.object({
  list: z.enum(WORK_LISTS),
  period: MeasurePeriodEnum.default('3m'),
});

export const getTeamPersonWork = defineEndpoint({
  id: 'team.work',
  method: 'GET',
  path: '/team/people/{id}/work',
  summary:
    "The rows behind one number of a person's record. A task's words show only to those who may read them",
  auth: 'session',
  permission: 'team.read',
  aiTier: 'none',
  params: IdParams,
  query: PersonWorkQuery,
  response: z.object({ items: z.array(WorkItem), total: z.number().int() }),
});
