import { z } from 'zod';
import { defineEndpoint } from '../api/contract';
import { RouteDefinition, StepDefinition } from '../process/definition';
import { RouteEdits } from '../process/edit';

export const ProcessSummary = z.object({
  key: z.string(),
  version: z.number().int(),
  name: z.string(),
  departmentCode: z.string(),
  stepCount: z.number().int(),
});
export type ProcessSummary = z.infer<typeof ProcessSummary>;

export const ProcessKeyParams = z.object({ key: z.string().regex(/^[a-z][a-z0-9-]*$/) });
export const ProcessStepParams = ProcessKeyParams.extend({ step: z.string().min(1).max(4) });

export const listProcesses = defineEndpoint({
  id: 'processes.list',
  method: 'GET',
  path: '/processes',
  summary: 'The processes COAL runs; the R&D route is the first',
  auth: 'session',
  permission: 'processes.read',
  aiTier: 'read',
  response: z.object({ items: z.array(ProcessSummary) }),
});

export const getProcess = defineEndpoint({
  id: 'processes.get',
  method: 'GET',
  path: '/processes/{key}',
  summary: "A process's current version: steps, doers, signers and links",
  auth: 'session',
  permission: 'processes.read',
  aiTier: 'read',
  params: ProcessKeyParams,
  response: RouteDefinition,
});

export const getProcessStep = defineEndpoint({
  id: 'processes.getStep',
  method: 'GET',
  path: '/processes/{key}/steps/{step}',
  summary: "One step's definition",
  auth: 'session',
  permission: 'processes.read',
  aiTier: 'read',
  params: ProcessStepParams,
  response: StepDefinition,
});

/**
 * Setting a route up (docs/route-page.md): the admin's, on the route page, and never the
 * assistant's. A route is named by its key, so the same page serves any process; the website
 * shows only the R&D route.
 */
export const RouteSetupRole = z.object({
  key: z.string(),
  name: z.string(),
  /** How many people hold it: what a change to a step it does or signs touches. */
  people: z.number().int(),
});
export type RouteSetupRole = z.infer<typeof RouteSetupRole>;

export const RouteSetup = z.object({
  key: z.string(),
  /** The route in use. A change names it as what it was made from. */
  version: z.number().int(),
  /** The route as it is, with the steps taken off it (`retired_steps`). */
  route: RouteDefinition,
  /** The roles a step may name. */
  roles: z.array(RouteSetupRole),
  /** The roles whose every holder may be asked to sign a step. */
  everyoneSigns: z.array(z.string()),
  /**
   * With a change, or the preview of one: how many projects under way it reaches. Numbers only:
   * the admin sees no project.
   */
  reach: z
    .object({
      /** They take the change from the next stage they start: nothing in progress changes. */
      next: z.number().int(),
      /** It does not reach them: everything it changes is in stages they have already started. */
      notReached: z.number().int(),
    })
    .optional(),
});
export type RouteSetup = z.infer<typeof RouteSetup>;

export const getRouteSetup = defineEndpoint({
  id: 'processes.setup',
  method: 'GET',
  path: '/processes/{key}/setup',
  summary:
    'A route as it is set up: its steps with who does and signs each and what each starts after, the steps taken off it, and the roles a step may name with how many people hold each',
  auth: 'session',
  permission: 'processSetup.read',
  aiTier: 'none',
  params: ProcessKeyParams,
  response: RouteSetup,
});

const PreviewQuery = z.object({ preview: z.stringbool().default(false) });

export const ChangeRouteBody = z.object({
  /** The version the edits were made from. Refused if the route has changed since. */
  basedOn: z.number().int().min(1),
  edits: RouteEdits,
});
export type ChangeRouteBody = z.infer<typeof ChangeRouteBody>;

export const changeRoute = defineEndpoint({
  id: 'processes.change',
  method: 'POST',
  path: '/processes/{key}/versions',
  summary:
    'Put a changed route into use: the steps, who does and signs each, what each starts after, the send-backs and the stage names. Everything else a route says is carried as it is. Projects started from now on run the new route, and a project under way takes it from the next stage it starts: nothing in a stage it has started changes. With `preview=true` nothing changes: the change is checked, and the answer says how many projects under way it would reach',
  auth: 'session',
  permission: 'processSetup.write',
  // How Jayon's work runs is for the admin to set, on the page.
  aiTier: 'never',
  params: ProcessKeyParams,
  query: PreviewQuery,
  body: ChangeRouteBody,
  response: RouteSetup,
  status: 201,
});
