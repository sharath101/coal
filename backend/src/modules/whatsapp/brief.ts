import {
  answerText,
  bold,
  cutLines,
  dayName,
  safe,
  STATUS_MARKS,
  stepLabel,
  WA_LIMITS,
  type EndpointOutput,
  type listProjectDocuments,
  type ProjectDetail,
  type RouteView,
  type StepView,
} from '@coal/shared';
import { insertChat } from '../ai/service';
import { answerMessage } from '../ai/turn';
import { findProject } from '../rnd/projects';
import { updateLink } from './links';
import { opens, type Talk } from './talk';
import { callAs } from './work';

/** What the assistant is asked for: the papers in a few lines, and never what to decide. */
const ASK = (step: string) =>
  `I am about to sign ${step}. In at most four short lines, each starting with "- ", tell me from this step's own documents: why it is asked for, what it costs if a budget is stated, and the main risk they name. Give figures exactly as the documents have them, and leave out a line when they say nothing on it. Do not advise me what to decide. If you can open none of the documents, answer only: none.`;

/**
 * The checkpoint brief (docs/whatsapp-messages.md#examples): what a signer needs to have seen
 * before they open the signing screen. Every fact is from COAL's records. Only the lines on why it
 * is asked for are the assistant's, from the papers this person may read; without the assistant,
 * or where only status may be told, the brief comes without them.
 */
export async function sendBrief(talk: Talk, projectId: string, stepKey: string): Promise<void> {
  const { deps, person, s } = talk;
  const as = <T>(id: string, params: object, query = {}) =>
    callAs<T>(deps, person, id, { params, query });
  const [project, route, docs] = await Promise.all([
    as<ProjectDetail>('projects.get', { id: projectId }),
    as<RouteView>('projects.route', { id: projectId }),
    as<EndpointOutput<typeof listProjectDocuments>>(
      'documents.list',
      { id: projectId },
      { step: stepKey },
    ),
  ]);
  const step = route.steps.find((x) => x.key === stepKey);
  if (!step) return;
  const path = `/projects/${projectId}?step=${encodeURIComponent(stepKey)}`;
  const name = `step ${stepLabel(stepKey)}, ${safe(step.name)}`;
  const signed = (x: StepView) => x.approvedBy.map((p) => safe(p.name)).join(', ');
  const others = step.withSigners?.pending.filter((p) => p.id !== person.actor.userId) ?? [];
  const stillOpen = route.steps.filter(
    (x) => x.key !== stepKey && ['in_progress', 'returned', 'in_review'].includes(x.status),
  );
  const late = route.steps.filter((x) => x.daysLate > 0 && x.key !== stepKey);
  const papers = docs.items.filter((d) => !d.restricted);
  const written = await whyLines(talk, projectId, stepKey, name, papers.length > 0);

  const facts = [
    ...(papers.length > 0
      ? [
          `- Papers: ${papers
            .slice(0, 4)
            .map((d) => (s.level === 'everything' ? safe(d.title) : d.number))
            .join(', ')}${papers.length > 4 ? ` and ${papers.length - 4} more` : ''}`,
        ]
      : []),
    ...(signed(step) ? [`- Signed already: ${signed(step)}`] : []),
    ...(others.length > 0 ? [`- Also asked: ${others.map((p) => safe(p.name)).join(', ')}`] : []),
    ...(project.forecastLaunch
      ? [
          `- Launch expected ${dayName(project.forecastLaunch, s.today)}${
            project.plannedLaunch && project.plannedLaunch !== project.forecastLaunch
              ? `, planned ${dayName(project.plannedLaunch, s.today)}`
              : ''
          }`,
        ]
      : []),
    ...(stillOpen.length > 0
      ? [
          `- Still open: ${stillOpen
            .slice(0, 3)
            .map((x) => `step ${stepLabel(x.key)}, ${safe(x.name)}`)
            .join('; ')}`,
        ]
      : []),
    ...(late.length > 0
      ? [
          `- ${STATUS_MARKS.late} Late: ${late
            .slice(0, 3)
            .map((x) => `step ${stepLabel(x.key)} by ${x.daysLate} working days`)
            .join('; ')}`,
        ]
      : []),
  ];
  const body = [
    bold(`${step.name}: ${project.code}${s.level === 'everything' ? ` ${project.name}` : ''}`),
    `You are asked to sign ${name}.`,
    ...(written ? ['', written] : []),
    '',
    ...facts,
    ...(s.ask ? ['', 'Reply with any question before you sign.'] : []),
  ].join('\n');
  await talk.say(opens(cutLines(body, WA_LIMITS.body), path, 'Open and sign'), {
    projectId,
    stepKey,
  });
}

/**
 * The assistant's lines on why it is asked for, in a chat of its own about this step, so a
 * question typed after the brief goes on from it. Empty when it can't: the facts stand alone.
 */
async function whyLines(
  talk: Talk,
  projectId: string,
  stepKey: string,
  name: string,
  hasPapers: boolean,
): Promise<string> {
  const { deps, person, s } = talk;
  if (!deps.ai || s.level !== 'everything' || !hasPapers) return '';
  const project = await findProject(deps.db, deps.config.orgId, projectId);
  if (!project) return '';
  const chat = await deps.db.transaction((tx) =>
    insertChat(tx, {
      orgId: deps.config.orgId,
      userId: person.actor.userId,
      runId: project.processRunId,
      context: { projectId, stepKey },
      channel: 'whatsapp',
      webOn: false,
    }),
  );
  await updateLink(deps.db, person.link.id, { chatId: chat.id });
  person.link.chatId = chat.id;
  try {
    const { message } = await answerMessage({
      deps,
      provider: deps.ai,
      ctx: person.ctx,
      actor: person.actor,
      chat,
      text: ASK(name),
      files: [],
      controller: new AbortController(),
      emit: () => undefined,
    });
    const said = message.parts.find((p) => p.type === 'text');
    const words = said ? answerText(said.text, [], s) : '';
    return /^none\.?$/i.test(words) ? '' : cutLines(words, 520);
  } catch {
    // The person's limit is used up, or the assistant is away: the brief comes with its facts.
    return '';
  }
}
