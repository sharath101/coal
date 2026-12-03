import { z } from 'zod';
import { defineEndpoint } from '../api/contract';
import { AI_PERIODS, MAX_LIMIT_USD } from '../rules/ai-use';
import { Id, IdParams } from './common';

/**
 * How much of the assistant each person may use (docs/ai-use.md). A person sees their own use as
 * shares of their limits, never as money; the admin sets the limits, sees everyone's use and
 * answers requests for more. None of it is the assistant's.
 */
export const AiPeriodKey = z.enum(AI_PERIODS);

// What a person sees

export const MyAiPeriod = z.object({
  period: AiPeriodKey,
  /** Used over the limit with any extra: 1 or more once reached. */
  share: z.number(),
  reached: z.boolean(),
  /** The day it starts again, Indian time. */
  resetsOn: z.string(),
});
export type MyAiPeriod = z.infer<typeof MyAiPeriod>;

export const MyAiRequest = z.object({
  id: Id,
  period: AiPeriodKey,
  reason: z.string(),
  createdAt: z.string(),
});
export type MyAiRequest = z.infer<typeof MyAiRequest>;

export const MyAiUse = z.object({
  /** Only the periods that have a limit, day first. None: no limit at all. */
  periods: z.array(MyAiPeriod),
  /** The period nearest its limit. */
  closest: AiPeriodKey.nullable(),
  /** The period that stops me now. */
  blockedBy: AiPeriodKey.nullable(),
  /** I may ask for more: a limit is at least 80% used and nothing is waiting. */
  mayAsk: z.boolean(),
  /** My request the admin hasn't answered yet. */
  waiting: MyAiRequest.nullable(),
});
export type MyAiUse = z.infer<typeof MyAiUse>;

export const getMyAiUse = defineEndpoint({
  id: 'ai.use.read',
  method: 'GET',
  path: '/ai/use',
  summary:
    'How much of my assistant use I have used, by period, and my request for more if one is waiting',
  auth: 'session',
  permission: 'ai.use.read',
  aiTier: 'none',
  response: MyAiUse,
});

export const AskForMoreBody = z.object({
  /** Why: a few words, which the admin reads with my name. */
  reason: z.string().trim().min(3).max(300),
});
export type AskForMoreBody = z.infer<typeof AskForMoreBody>;

export const askForMoreAi = defineEndpoint({
  id: 'ai.use.ask',
  method: 'POST',
  path: '/ai/use/requests',
  summary: 'Ask the admin for more assistant use, once a limit is at least 80% used',
  auth: 'session',
  permission: 'ai.use.ask',
  // The assistant never asks for more of itself.
  aiTier: 'never',
  body: AskForMoreBody,
  response: MyAiUse,
  status: 201,
});

export const withdrawAiRequest = defineEndpoint({
  id: 'ai.use.withdraw',
  method: 'POST',
  path: '/ai/use/requests/{id}/withdraw',
  summary: 'Withdraw my request for more assistant use before the admin answers it',
  auth: 'session',
  permission: 'ai.use.withdraw',
  aiTier: 'never',
  params: IdParams,
  response: MyAiUse,
});

// What the admin sees and sets

const Usd = z.number().min(0).max(MAX_LIMIT_USD);

/** A limit for each period, in US dollars. Null: no limit. */
export const AiLimitSet = z.object({
  day: Usd.nullable(),
  week: Usd.nullable(),
  month: Usd.nullable(),
  year: Usd.nullable(),
});
export type AiLimitSet = z.infer<typeof AiLimitSet>;

export const AiRoleOption = z.object({
  key: z.string(),
  name: z.string(),
  /** How many people hold it now. */
  people: z.number().int(),
});
export type AiRoleOption = z.infer<typeof AiRoleOption>;

export const AiRoleLimits = AiRoleOption.extend({ limits: AiLimitSet });
export type AiRoleLimits = z.infer<typeof AiRoleLimits>;

export const AiRoleUse = AiRoleOption.extend({ usedUsd: z.number() });
export type AiRoleUse = z.infer<typeof AiRoleUse>;

export const AiPeriodTotals = z.object({
  period: AiPeriodKey,
  usedUsd: z.number(),
  /** Every person's own limit added up, with the extra given in the period. Null: someone has none. */
  figureUsd: z.number().nullable(),
  /** Every role that anyone holds, most used first. */
  byRole: z.array(AiRoleUse),
});
export type AiPeriodTotals = z.infer<typeof AiPeriodTotals>;

export const AiExtraRequest = z.object({
  id: Id,
  person: z.object({ id: Id, name: z.string(), roleName: z.string() }),
  period: AiPeriodKey,
  reason: z.string(),
  status: z.enum(['pending', 'approved', 'declined', 'withdrawn']),
  createdAt: z.string(),
  /** The person's use and limit (with extra) for the period now. No limit: null. */
  usedUsd: z.number(),
  limitUsd: z.number().nullable(),
  /** What the admin is offered to give: the person's limit for the period. */
  suggestedUsd: z.number(),
  grantedUsd: z.number().nullable(),
  decidedAt: z.string().nullable(),
  decidedBy: z.string().nullable(),
  note: z.string().nullable(),
});
export type AiExtraRequest = z.infer<typeof AiExtraRequest>;

export const AiUseSetup = z.object({
  everyone: AiLimitSet,
  /** The roles with limits of their own. */
  roles: z.array(AiRoleLimits),
  /** Every role a limit can be set for. */
  roleOptions: z.array(AiRoleOption),
  /** Day, week, month and year so far. */
  periods: z.array(AiPeriodTotals),
  waiting: z.array(AiExtraRequest),
  /** Answered or withdrawn in the last 90 days, newest first. */
  decided: z.array(AiExtraRequest),
});
export type AiUseSetup = z.infer<typeof AiUseSetup>;

export const getAiUseSetup = defineEndpoint({
  id: 'aiUse.read',
  method: 'GET',
  path: '/ai-use',
  summary:
    'The assistant limits for everyone and by role, what has been used so far by role and for the company, and the requests for more',
  auth: 'session',
  permission: 'aiUse.read',
  aiTier: 'none',
  response: AiUseSetup,
});

export const AiPersonUse = z.object({
  id: Id,
  name: z.string(),
  roleName: z.string(),
  usedUsd: z.number(),
  /** Their own limit for the period, with extra. Null: none. */
  limitUsd: z.number().nullable(),
  share: z.number().nullable(),
});
export type AiPersonUse = z.infer<typeof AiPersonUse>;

export const AiPeopleQuery = z.object({ period: AiPeriodKey.default('month') });

export const getAiUsePeople = defineEndpoint({
  id: 'aiUse.people',
  method: 'GET',
  path: '/ai-use/people',
  summary: 'Everyone’s assistant use in a period, by name, most used first',
  auth: 'session',
  permission: 'aiUse.people',
  aiTier: 'none',
  query: AiPeopleQuery,
  response: z.object({ period: AiPeriodKey, people: z.array(AiPersonUse) }),
});

export const PutAiLimitsBody = z.object({
  everyone: AiLimitSet,
  roles: z.array(z.object({ roleKey: z.string().min(1).max(60), limits: AiLimitSet })).max(200),
});
export type PutAiLimitsBody = z.infer<typeof PutAiLimitsBody>;

export const putAiLimits = defineEndpoint({
  id: 'aiUse.limits.write',
  method: 'PUT',
  path: '/ai-use/limits',
  summary:
    'Set the assistant limits: for everyone, and for each role that gets its own instead. Every limit is per person',
  auth: 'session',
  permission: 'aiUse.limits.write',
  aiTier: 'never',
  body: PutAiLimitsBody,
  response: AiUseSetup,
});

export const DecideAiRequestBody = z
  .object({
    approve: z.boolean(),
    /** What to give, in US dollars. Only with `approve`. */
    grantUsd: z.number().positive().max(MAX_LIMIT_USD).optional(),
    note: z.string().trim().max(300).optional(),
  })
  .refine((body) => !body.approve || body.grantUsd !== undefined, {
    message: 'Say how much to give.',
    path: ['grantUsd'],
  });
export type DecideAiRequestBody = z.infer<typeof DecideAiRequestBody>;

export const decideAiRequest = defineEndpoint({
  id: 'aiUse.requests.decide',
  method: 'POST',
  path: '/ai-use/requests/{id}/decide',
  summary:
    'Approve a request for more assistant use, with how much to give, or decline it. The person is told',
  auth: 'session',
  permission: 'aiUse.requests.decide',
  aiTier: 'never',
  params: IdParams,
  body: DecideAiRequestBody,
  response: AiUseSetup,
});
