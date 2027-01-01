import {
  allPieces,
  createUpload,
  FILES_FROM,
  getDesign,
  getDesignVersionLinks,
  givePieces,
  listChats,
  listDesignProjects,
  listDesigns,
  listTestParts,
  proposeDesign,
  stillTyped,
  TEST_PARTS_FOLDER,
  titleWithoutSizes,
  type BridgeAnswer,
  type BridgeQuestions,
  type Design,
  type DesignProposal,
  type DesignSize,
  type ProposeResult,
  type Typed,
} from '@coal/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api, isSignedOut } from './api';
import { queryKeys } from './queries';
import { useRemembered } from './remembered';
import { askSolidWorks, bridgeNow, SolidWorksError } from './solidworks';
import { FileNotFetchedError, sendBytes } from './upload';

export const designKeys = {
  /** Of a project, or, for null, the admin's test parts. */
  list: (projectId: string | null) => ['designs', projectId ?? 'tests'] as const,
  one: (id: string) => ['design', id] as const,
};

/** The projects the person works on: a panel beside their work offers no others. */
export const useDesignProjects = () =>
  useQuery({
    queryKey: ['design-projects'],
    queryFn: async () => (await api(listDesignProjects, {})).items,
  });

export const useDesigns = (projectId: string | null) =>
  useQuery({
    queryKey: designKeys.list(projectId ?? ''),
    queryFn: () => api(listDesigns, { params: { id: projectId as string } }),
    enabled: !!projectId,
  });

/** The parts the admin made to try the design assistant, in no project. */
export const useTestParts = () =>
  useQuery({
    queryKey: designKeys.list(null),
    queryFn: async () => (await api(listTestParts)).items,
  });

/** My chat with the assistant about a design: each person has one, the newest. */
export const useDesignChat = (designId: string) =>
  useQuery({
    queryKey: [...queryKeys.chats, 'design', designId],
    queryFn: async () =>
      (await api(listChats, { query: { 'filter[design]': designId, limit: 1 } })).items[0] ?? null,
  });

/** One design. Asked again while the 3D view of a saved version is still being made. */
export const useDesign = (id: string | null) =>
  useQuery({
    queryKey: designKeys.one(id ?? ''),
    queryFn: () => api(getDesign, { params: { id: id as string } }),
    enabled: !!id,
    refetchInterval: (query) =>
      query.state.data?.versions[0]?.model?.status === 'waiting' ? 5000 : false,
  });

/** A design with what COAL just said of one of its proposals, unless there is a newer one by now. */
function withAnswer(design: Design, answer: DesignProposal): Design {
  const newer = (p: DesignProposal | null) => (p && p.number > answer.number ? p : answer);
  return {
    ...design,
    proposal: newer(design.proposal),
    part: answer.kind === 'part' ? newer(design.part) : design.part,
  };
}

/**
 * Asks for a design again. An answer about a proposal of it is shown at once: the rest can be long in coming,
 * and the old part would stand there meanwhile as if it were the new one.
 */
export function useRefreshDesign(design: Pick<Design, 'id' | 'projectId'>) {
  const queryClient = useQueryClient();
  const place = designKeys.one(design.id);
  return (answer?: DesignProposal) => {
    if (answer) {
      queryClient.setQueryData<Design>(place, (now) => now && withAnswer(now, answer));
    }
    return Promise.all([
      queryClient.invalidateQueries({ queryKey: place }),
      queryClient.invalidateQueries({ queryKey: designKeys.list(design.projectId) }),
    ]);
  };
}

/** What a person typed over the sizes of a design's part, for as long as it is in no part yet. */
export function useTyped(design: Design) {
  const sizes = design.part?.sizes ?? [];
  const [all, remember] = useRemembered<Typed>(`typed ${design.id}`, {});
  const typed = stillTyped(sizes, all);
  // The part has another number there by now. What was typed over the old one is gone, also should that come back.
  const isOver = Object.keys(typed).length < Object.keys(all).length;
  useEffect(() => {
    if (isOver) remember((was) => stillTyped(sizes, was));
  });
  return {
    typed,
    type: (name: string, words: string) => {
      const over = sizes.find((s) => s.name === name)?.value ?? null;
      remember((was) => ({ ...was, [name]: { words, over } }));
    },
    forgetTyped: () => remember(() => ({})),
  };
}

/** A part that a person asked COAL to make anew. It is gone once that part is there. */
interface PartUpdate {
  /** The part it is made from: the same steps. */
  part: DesignProposal;
  /** Sizes of theirs. Left out, it keeps the ones it has: then it is about its threads. */
  sizes?: DesignSize[];
  busy?: true;
  /** COAL tried its threads again, and could cut no more of them: it is still the part it was. */
  isSame?: true;
  /** Why it could not be made: what COAL found wrong with it, or what went wrong. */
  problems?: ProposeResult['problems'];
  error?: unknown;
  /** The part that was shown when that was said. */
  shown?: number | undefined;
}

/**
 * Makes a part anew as a person asks for it. One at a time: every button that asks for one, in either tab,
 * knows of the other, and what COAL said of it is still there after a look at another tab.
 */
export function useUpdatePart(design: Design) {
  const queryClient = useQueryClient();
  const refresh = useRefreshDesign(design);
  const { forgetTyped } = useTyped(design);
  const [last, remember] = useRemembered<PartUpdate | null>(`update ${design.id}`, null);
  const forget = () => remember(() => null);
  const make = async (part: DesignProposal, sizes?: DesignSize[]) => {
    const update = { part, ...(sizes && { sizes }) };
    const failed = async (why: Pick<PartUpdate, 'problems' | 'error'>) => {
      // There can be another part by now, and that can be what was wrong.
      await refresh();
      const now = queryClient.getQueryData<Design>(designKeys.one(design.id));
      remember(() => ({ ...update, ...why, shown: now?.part?.number }));
    };
    remember(() => ({ ...update, busy: true }));
    try {
      const { proposal, problems, same } = await api(proposeDesign, {
        params: { id: design.id },
        body: {
          kind: 'part',
          // What they changed is the part that they saw, and there can be a newer one.
          from: part.number,
          title: sizes ? titleWithoutSizes(part.title, design.name) : part.title,
          sizes: sizes ?? part.sizes,
          steps: part.steps,
          leftOut: part.leftOut,
        },
      });
      if (!proposal) return await failed({ problems });
      void refresh(proposal);
      if (sizes) forgetTyped();
      remember(() => (same ? { ...update, isSame: true, shown: proposal.number } : null));
    } catch (error) {
      if (isSignedOut(error)) forget();
      else await failed({ error });
    }
  };
  // What was wrong is of no use any more once there is a later part than was shown with it.
  const isOfUse = last?.busy || last?.shown === design.part?.number;
  return { update: isOfUse ? last : null, make, forget };
}

/** Where the add-in keeps a design's files on the designer's computer. */
export const folderOf = (design: Design) => ({
  project: design.projectCode ?? TEST_PARTS_FOLDER,
  design: design.name,
});

/**
 * What an add-in from before `FILES_FROM` does over a connection of its own. In SolidWorks that is
 * refused more often than not: then the designer is told what helps, and not what broke.
 */
const byItself = <A extends 'upload' | 'open'>(
  action: A,
  question: BridgeQuestions[A],
): Promise<BridgeAnswer<A>> =>
  askSolidWorks(action, question).catch((error: unknown) => {
    const isRefused =
      error instanceof SolidWorksError && /HttpRequest|TaskCanceled/.test(error.message);
    throw isRefused ? new SolidWorksError(error.message, 'old') : error;
  });

/**
 * Sends one file the add-in prepared to COAL's storage, by a one-time link. The page does it itself, in
 * the way that it got here: that works whatever stands between SolidWorks and the internet.
 */
export async function sendFile(file: { key: string; name: string; size: number }): Promise<string> {
  const { file: started, upload } = await api(createUpload, {
    body: { name: file.name, size: file.size, purpose: 'design' },
  });
  const { key } = file;
  if (bridgeNow() < FILES_FROM) {
    await byItself('upload', { key, url: upload.url, headers: upload.headers });
    return started.id;
  }
  const pieces = await allPieces((from) => askSolidWorks('piece', { key, from }));
  await sendBytes(upload, new Blob(pieces));
  return started.id;
}

/** Hands the add-in a file of COAL's, for it to open. The key it is known by then. */
async function handOver(url: string): Promise<string> {
  const got = await fetch(url).catch(() => null);
  if (!got?.ok) throw new FileNotFetchedError();
  const bytes = new Uint8Array(await got.arrayBuffer());
  return givePieces(bytes, (key, data) => askSolidWorks('give', { key, data }));
}

/** Opens a saved version in SolidWorks, from copies in COAL's folder on the designer's computer. */
export async function openVersion(design: Design, version: number) {
  const { files } = await api(getDesignVersionLinks, { params: { id: design.id, n: version } });
  const all = files
    .filter((f) => f.role === 'native')
    .map(({ name, link }) => ({ name, url: link.url }));
  const where = { ...folderOf(design), version };
  if (bridgeNow() < FILES_FROM) return byItself('open', { ...where, files: all });
  const given = [];
  for (const { name, url } of all) given.push({ name, key: await handOver(url) });
  return askSolidWorks('open', { ...where, files: given });
}
