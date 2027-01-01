'use client';

import {
  ApiError,
  getActivity,
  getChat,
  getDocument,
  getMe,
  getMyTeam,
  getOrgChart,
  getProcess,
  getRouteSetup,
  getProject,
  getProjectRoute,
  getResearch,
  getStep,
  getTask,
  getTeamChart,
  getTeamPerson,
  getTeamPersonWork,
  getTimeline,
  getWidget,
  listAssignChoices,
  listAttachments,
  listChats,
  listDeviations,
  listDocumentTypes,
  listNotifications,
  listProductLines,
  listProjectDocuments,
  listProjects,
  listResearch,
  listRoles,
  listSignatureRequests,
  listSources,
  listTasks,
  listTemplates,
  listUsers,
  listDashboards,
  getMyAiUse,
  getAiUseSetup,
  getAiUsePeople,
  getMyWhatsApp,
  getPhone,
  getWhatsAppSetup,
  type AiPeriod,
  listWidgets,
  search,
  type WORK_LISTS,
  type DocumentDetail,
  type EndpointOutput,
  type MeasurePeriod,
  type ProjectSummary,
  type WidgetKey,
} from '@coal/shared';
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect } from 'react';
import { api, notSignedIn } from './api';

export const queryKeys = {
  me: ['me'] as const,
  roles: ['roles'] as const,
  orgChart: ['org-chart'] as const,
  productLines: ['product-lines'] as const,
  projects: ['projects'] as const,
  project: (id: string) => ['project', id] as const,
  route: (id: string) => ['project', id, 'route'] as const,
  step: (id: string, key: string) => ['project', id, 'step', key] as const,
  activity: (id: string) => ['project', id, 'activity'] as const,
  tasks: ['tasks'] as const,
  // Under the tasks' key, so refreshing the lists also refreshes one task.
  task: (id: string) => ['tasks', 'one', id] as const,
  chats: ['chats'] as const,
  chat: (id: string) => ['chats', id] as const,
  people: ['people'] as const,
  // My team: a team and a person's record hang under one key, so one refresh reaches both.
  team: ['team'] as const,
  teamOf: (of: string | null, period: string) => ['team', 'of', of ?? 'me', period] as const,
  teamChart: ['team', 'chart'] as const,
  teamPerson: (id: string, period: string) => ['team', 'person', id, period] as const,
  teamWork: (id: string, period: string, list: string) =>
    ['team', 'person', id, period, 'work', list] as const,
  // Under the project's key, so refreshing a project also refreshes what hangs on it.
  projectDocuments: (id: string) => ['project', id, 'documents'] as const,
  attachments: (id: string) => ['project', id, 'attachments'] as const,
  sources: (id: string) => ['project', id, 'sources'] as const,
  documents: ['document'] as const,
  document: (id: string, version: number | null) => ['document', id, version ?? 'latest'] as const,
  documentTypes: ['document-types'] as const,
  templates: ['templates'] as const,
  signatureRequests: ['signature-requests'] as const,
  widgets: ['widgets'] as const,
  dashboards: ['dashboards'] as const,
  routeSetup: (key: string) => ['route-setup', key] as const,
  widget: (key: string) => ['widgets', key] as const,
  deviations: ['deviations'] as const,
  notifications: ['notifications'] as const,
  // My own use of the assistant, and the admin's page of limits (docs/ai-use.md).
  aiUse: ['ai-use'] as const,
  aiUseSetup: ['ai-use-setup'] as const,
  aiUsePeople: (period: string) => ['ai-use-setup', 'people', period] as const,
  // My phone on WhatsApp, the made-up phone, and the admin's page of what each role gets.
  whatsapp: ['whatsapp'] as const,
  phone: ['whatsapp', 'phone'] as const,
  whatsappSetup: ['whatsapp-setup'] as const,
  process: (key: string) => ['process', key] as const,
  projectOptions: ['projects', 'options'] as const,
  // Under the project's key, so refreshing a project also refreshes its dates.
  timeline: (id: string) => ['project', id, 'timeline'] as const,
  research: ['research'] as const,
  researchRun: (id: string) => ['research', id] as const,
};

/** `again`: how soon it is asked once more where COAL doesn't answer, such as while it is updated, in milliseconds. */
export const useMe = (again: number | false = false) =>
  useQuery({
    queryKey: queryKeys.me,
    queryFn: () => api(getMe),
    refetchInterval: ({ state: { error } }) => {
      // That nobody is signed in is an answer.
      const isAnswer = error instanceof ApiError && error.code === 'NOT_SIGNED_IN';
      return error && !isAnswer ? again : false;
    },
  });

/**
 * Where COAL answers that nobody is signed in any more, it is asked at once who is, and the page goes to sign in. Only
 * where all that was typed is still there after that, as beside a design: any other form says what is wrong, and keeps
 * the words.
 */
export function useSignInAgain(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const stop = notSignedIn.watch(() => {
      // Its own answer can be one of those too: it is not asked again while it is being asked.
      void queryClient.invalidateQueries({ queryKey: queryKeys.me }, { cancelRefetch: false });
    });
    return () => void stop();
  }, [queryClient]);
}

/** Departments, roles and positions with their open seats: seats change as people sign up, so it is read afresh. */
export const useRoles = () =>
  useQuery({ queryKey: queryKeys.roles, queryFn: () => api(listRoles), refetchOnMount: 'always' });

/** The org chart: every position and who holds it. */
export const useOrgChart = () =>
  useQuery({
    queryKey: queryKeys.orgChart,
    queryFn: async () => (await api(getOrgChart)).positions,
  });

export const useProductLines = () =>
  useQuery({
    queryKey: queryKeys.productLines,
    queryFn: async () => (await api(listProductLines)).items,
    staleTime: Infinity,
  });

/** My team, or the team of someone below me (docs/my-team.md). */
export const useTeam = (of: string | null, period: MeasurePeriod) =>
  useQuery({
    queryKey: queryKeys.teamOf(of, period),
    queryFn: () => api(getMyTeam, { query: { period, ...(of && { of }) } }),
    placeholderData: keepPreviousData,
  });

/** The whole org chart, for the VP and the Board (docs/my-team.md#the-pages). */
export const useTeamChart = () =>
  useQuery({ queryKey: queryKeys.teamChart, queryFn: () => api(getTeamChart) });

/** One person's record over a period. */
export const useTeamPerson = (id: string, period: MeasurePeriod) =>
  useQuery({
    queryKey: queryKeys.teamPerson(id, period),
    queryFn: () => api(getTeamPerson, { params: { id }, query: { period } }),
    placeholderData: keepPreviousData,
  });

/** The rows behind one number of a record, fetched when the number is pressed. */
export const useTeamWork = (
  id: string,
  period: MeasurePeriod,
  list: (typeof WORK_LISTS)[number] | null,
) =>
  useQuery({
    queryKey: queryKeys.teamWork(id, period, list ?? 'none'),
    queryFn: () =>
      api(getTeamPersonWork, {
        params: { id },
        query: { period, list: list as (typeof WORK_LISTS)[number] },
      }),
    enabled: list !== null,
  });

/** Everyone in the directory, for pickers (up to 100 people until the directory has search). */
export const usePeople = () =>
  useQuery({
    queryKey: queryKeys.people,
    queryFn: async () => (await api(listUsers, { query: { limit: 100 } })).items,
  });

export function useProjects(status: ProjectSummary['status'] | '') {
  return useInfiniteQuery({
    queryKey: [...queryKeys.projects, status],
    queryFn: ({ pageParam }) =>
      api(listProjects, {
        query: {
          limit: 20,
          ...(pageParam && { cursor: pageParam }),
          ...(status && { 'filter[status]': status }),
        },
      }),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export const useProject = (id: string) =>
  useQuery({ queryKey: queryKeys.project(id), queryFn: () => api(getProject, { params: { id } }) });

export const useProjectRoute = (id: string, enabled = true) =>
  useQuery({
    queryKey: queryKeys.route(id),
    queryFn: () => api(getProjectRoute, { params: { id } }),
    enabled: enabled && !!id,
  });

export const useStepDetail = (id: string, key: string, enabled: boolean) =>
  useQuery({
    queryKey: queryKeys.step(id, key),
    queryFn: () => api(getStep, { params: { id, key } }),
    enabled,
  });

export function useActivity(id: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.activity(id),
    queryFn: ({ pageParam }) =>
      api(getActivity, {
        params: { id },
        query: { limit: 15, ...(pageParam && { cursor: pageParam }) },
      }),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useTasks(scope: 'mine' | 'assign' | 'queue' | 'sent', status: 'active' | 'closed') {
  return useInfiniteQuery({
    queryKey: [...queryKeys.tasks, scope, status],
    queryFn: ({ pageParam }) =>
      api(listTasks, {
        query: {
          limit: 25,
          scope,
          'filter[status]': status,
          ...(pageParam && { cursor: pageParam }),
        },
      }),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export const flatten = <T>(pages: { items: T[] }[] | undefined): T[] =>
  pages?.flatMap((p) => p.items) ?? [];

/** Each kind of document, with its active template. Changes only when a template is activated. */
/** The people a step's work can be given to, with what each has open; asked when the box opens. */
export const useAssignChoices = (taskId: string, enabled: boolean) =>
  useQuery({
    queryKey: [...queryKeys.task(taskId), 'assignees'],
    queryFn: () => api(listAssignChoices, { params: { id: taskId } }),
    enabled,
    retry: false,
  });

/** One task: mine, or one waiting in my role queue. */
export const useTask = (id: string | undefined) =>
  useQuery({
    queryKey: queryKeys.task(id ?? ''),
    queryFn: () => api(getTask, { params: { id: id ?? '' } }),
    enabled: !!id,
    retry: false,
  });

export const useDocumentTypes = () =>
  useQuery({
    queryKey: queryKeys.documentTypes,
    queryFn: async () => (await api(listDocumentTypes)).items,
  });

/** The template library. The API returns drafts and retired versions only to the VP and the Head. */
export const useTemplates = (enabled = true) =>
  useQuery({
    queryKey: queryKeys.templates,
    queryFn: async () => (await api(listTemplates)).items,
    enabled,
  });

/** One query for all of a project's documents; the step cards group them by step. */
export const useProjectDocuments = (id: string) =>
  useQuery({
    queryKey: queryKeys.projectDocuments(id),
    queryFn: async () => (await api(listProjectDocuments, { params: { id } })).items,
  });

export const useAttachments = (id: string) =>
  useQuery({
    queryKey: queryKeys.attachments(id),
    queryFn: async () => (await api(listAttachments, { params: { id }, query: {} })).items,
  });

export const useSources = (id: string) =>
  useQuery({
    queryKey: queryKeys.sources(id),
    queryFn: async () => (await api(listSources, { params: { id }, query: {} })).items,
  });

/** A document with one version in full: the latest, or `version`. */
export const useDocument = (
  id: string,
  version: number | null,
  { enabled = true }: { enabled?: boolean } = {},
) =>
  useQuery({
    queryKey: queryKeys.document(id, version),
    queryFn: () => api(getDocument, { params: { id }, query: version ? { version } : {} }),
    enabled,
    // Keeps the page on screen while another version loads.
    placeholderData: keepPreviousData,
    retry: false,
  });

export const useSignatureRequests = () =>
  useQuery({
    queryKey: queryKeys.signatureRequests,
    queryFn: async () => (await api(listSignatureRequests)).items,
  });

/**
 * After a change to a document the API returns the whole document: keep it as the page's data,
 * and refresh everything else that shows it (other versions, lists, the step, the task lists).
 */
export function useAfterDocumentChange(projectId: string) {
  const queryClient = useQueryClient();
  return async (doc: DocumentDetail) => {
    const key = queryKeys.document(doc.id, doc.current?.versionNo ?? null);
    queryClient.setQueryData(key, doc);
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: [...queryKeys.documents, doc.id],
        predicate: (q) => q.queryKey[2] !== key[2],
      }),
      queryClient.invalidateQueries({ queryKey: queryKeys.project(projectId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.tasks }),
      queryClient.invalidateQueries({ queryKey: queryKeys.signatureRequests }),
    ]);
  };
}

/** After any workflow action, what the person sees of a project, its tasks and the lists is stale. */
export function useRefreshProject(id: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.project(id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.tasks }),
      queryClient.invalidateQueries({ queryKey: queryKeys.projects }),
      // Submitting or approving a step makes and signs its sign-off record.
      queryClient.invalidateQueries({ queryKey: queryKeys.documents }),
      queryClient.invalidateQueries({ queryKey: queryKeys.signatureRequests }),
      queryClient.invalidateQueries({ queryKey: queryKeys.widgets }),
      queryClient.invalidateQueries({ queryKey: queryKeys.deviations }),
    ]);
}

/**
 * After work or dates change anywhere (a task done, a deviation recorded, a signature given),
 * the person's lists, the dates of every project and every widget are stale.
 */
export function useRefreshWork() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      [
        queryKeys.tasks,
        queryKeys.projects,
        // Every project page, with its route, dates and documents.
        ['project'],
        queryKeys.documents,
        queryKeys.signatureRequests,
        queryKeys.widgets,
        queryKeys.deviations,
        queryKeys.notifications,
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
}

/** What picks a widget's data: the card (compact) or the panel (expanded), a tab and filters. */
export type WidgetInfo = EndpointOutput<typeof listWidgets>['widgets'][number];

export type PlacedCard = EndpointOutput<typeof listWidgets>['cards'][number];

export interface WidgetParams {
  view: 'compact' | 'expanded';
  /** The size of the card that asks, in the compact view: it sets how many rows come back. */
  size?: PlacedCard['size'] | undefined;
  tab?: string | null | undefined;
  filters?: Partial<Record<WidgetFilter, string>> | undefined;
}

/**
 * What a card asks its widget for. Anything else that reads a card's numbers (the greeting) asks
 * the same way, so both share one request and can't disagree.
 */
export const cardParams = (card: PlacedCard): WidgetParams => ({
  view: 'compact',
  size: card.size,
  tab: card.tab ?? null,
  filters: card.filters ?? {},
});

export const WIDGET_FILTERS = [
  'project',
  'step',
  'kind',
  'due',
  'line',
  'stage',
  'health',
  'show',
] as const;
export type WidgetFilter = (typeof WIDGET_FILTERS)[number];

/** The Dashboards as the admin set them up: the views, the roles and what a card can be made of. */
export const useDashboardSetup = () =>
  useQuery({ queryKey: queryKeys.dashboards, queryFn: () => api(listDashboards) });

/** A route as the admin set it up: the route in use, the steps taken off it, and the roles a step may name. */
export const useRouteSetup = (key: string) =>
  useQuery({
    queryKey: queryKeys.routeSetup(key),
    queryFn: () => api(getRouteSetup, { params: { key } }),
  });

/** My Dashboard: its cards in order, and the widgets I may open. Changes only with my role's view. */
export const useWidgetLayout = () =>
  useQuery({ queryKey: [...queryKeys.widgets, 'layout'], queryFn: () => api(listWidgets) });

export function useWidget(key: WidgetKey, params: WidgetParams, enabled = true) {
  const filters = Object.entries(params.filters ?? {}).filter(([, v]) => v) as [
    WidgetFilter,
    string,
  ][];
  return useQuery({
    queryKey: [...queryKeys.widget(key), params.view, params.size ?? '', params.tab ?? '', filters],
    queryFn: () =>
      api(getWidget, {
        params: { key },
        query: {
          view: params.view,
          ...(params.size && { size: params.size }),
          ...(params.tab && { tab: params.tab }),
          ...Object.fromEntries(filters.map(([name, value]) => [`filter[${name}]`, value])),
        },
      }),
    enabled,
    // Keeps the table on screen while another tab or filter loads.
    placeholderData: keepPreviousData,
  });
}

/** Every project, for a project filter. Up to 100 until the list has search. */
export const useProjectOptions = (enabled = true) =>
  useQuery({
    queryKey: queryKeys.projectOptions,
    queryFn: async () => (await api(listProjects, { query: { limit: 100 } })).items,
    enabled,
  });

export const useTimeline = (id: string) =>
  useQuery({
    queryKey: queryKeys.timeline(id),
    queryFn: () => api(getTimeline, { params: { id } }),
  });

export const useDeviations = (projectId: string) =>
  useQuery({
    queryKey: [...queryKeys.deviations, projectId],
    queryFn: async () =>
      (await api(listDeviations, { query: { 'filter[project]': projectId, limit: 100 } })).items,
  });

/** My latest notifications, and how many are unread. */
/** How much of the assistant I have used. Fetched again after each reply and each notification. */
export const useMyAiUse = (enabled = true) =>
  useQuery({ queryKey: queryKeys.aiUse, queryFn: () => api(getMyAiUse), enabled });

/**
 * The admin's page of assistant limits. The admin has no bell or live stream, so it is fetched
 * again every minute and on coming back to the page.
 */
export const useAiUseSetup = () =>
  useQuery({
    queryKey: queryKeys.aiUseSetup,
    queryFn: () => api(getAiUseSetup),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });

/** My phone on WhatsApp. While a code waits for the phone, it is looked at again every other second. */
export const useMyWhatsApp = () =>
  useQuery({
    queryKey: queryKeys.whatsapp,
    queryFn: () => api(getMyWhatsApp),
    refetchInterval: (query) =>
      query.state.data && ['code', 'answered'].includes(query.state.data.state) ? 2_000 : false,
  });

/** The made-up phone: looked at often, since nothing pushes to it. */
export const usePhone = () =>
  useQuery({
    queryKey: queryKeys.phone,
    queryFn: () => api(getPhone),
    refetchInterval: (query) => (query.state.data?.typing ? 700 : 2_000),
    retry: false,
  });

export const useWhatsAppSetup = () =>
  useQuery({ queryKey: queryKeys.whatsappSetup, queryFn: () => api(getWhatsAppSetup) });

export const useAiUsePeople = (period: AiPeriod, enabled: boolean) =>
  useQuery({
    queryKey: queryKeys.aiUsePeople(period),
    queryFn: () => api(getAiUsePeople, { query: { period } }),
    enabled,
  });

export const useNotifications = () =>
  useQuery({
    queryKey: [...queryKeys.notifications, 'latest'],
    queryFn: () => api(listNotifications, { query: { limit: 10 } }),
  });

/**
 * The route in use: its stages and steps. It changes only when the admin changes it on the route
 * page, and the live stream then has it fetched again (`LiveUpdates`).
 */
export const useProcess = (key: string) =>
  useQuery({
    queryKey: queryKeys.process(key),
    queryFn: () => api(getProcess, { params: { key } }),
    staleTime: Infinity,
  });

/** My chats, most recently used first. */
export const useChats = () =>
  useQuery({
    queryKey: queryKeys.chats,
    queryFn: async () => (await api(listChats, { query: { limit: 50 } })).items,
  });

/** One chat with its messages and action cards. */
export const useChat = (id: string | null) =>
  useQuery({
    queryKey: queryKeys.chat(id ?? ''),
    queryFn: () => api(getChat, { params: { id: id as string } }),
    enabled: !!id,
  });

/** Projects, documents, tasks and people matching some words, for the @ picker. */
export const useSearch = (q: string) =>
  useQuery({
    queryKey: ['search', q] as const,
    queryFn: async () => (await api(search, { query: { q, limit: 5 } })).items,
    enabled: q.trim().length >= 2,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });

const STILL_WORKING = ['queued', 'running'];

/** My research, newest first. Checked again every few seconds while one is still working. */
export const useResearchRuns = () =>
  useQuery({
    queryKey: queryKeys.research,
    queryFn: async () => (await api(listResearch, { query: { limit: 50 } })).items,
    refetchInterval: (query) =>
      query.state.data?.some((r) => STILL_WORKING.includes(r.status)) ? 5000 : false,
  });

/** One research, with its report. Checked again every few seconds while it is still working. */
export const useResearchRun = (id: string) =>
  useQuery({
    queryKey: queryKeys.researchRun(id),
    queryFn: () => api(getResearch, { params: { id } }),
    refetchInterval: (query) =>
      query.state.data && STILL_WORKING.includes(query.state.data.status) ? 3000 : false,
  });
