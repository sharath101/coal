import {
  allPieces,
  completeUpload,
  createUpload,
  FILES_FROM,
  getDesign,
  getDesignVersionLinks,
  givePieces,
  listChats,
  listDesignProjects,
  listDesigns,
  listTestParts,
  saveDesignVersion,
  TEST_PARTS_FOLDER,
  type BridgeAnswer,
  type BridgeQuestions,
  type Design,
} from '@coal/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { queryKeys } from './queries';
import { askSolidWorks, bridgeNow, SolidWorksError } from './solidworks';
import { sendBytes, UploadTransferError } from './upload';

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

export function useRefreshDesign(design: Pick<Design, 'id' | 'projectId'>) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: designKeys.one(design.id) }),
      queryClient.invalidateQueries({ queryKey: designKeys.list(design.projectId) }),
    ]);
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
  if (!got?.ok) throw new UploadTransferError();
  const bytes = new Uint8Array(await got.arrayBuffer());
  return givePieces(bytes, (key, data) => askSolidWorks('give', { key, data }));
}

/**
 * Save to COAL: the add-in saves the open part, makes its STEP and the PDF of its drawing, each file
 * goes to storage, and COAL keeps them as a new version.
 */
export async function saveOpenPart(
  design: Design,
  note: string,
  onStep: (done: number, of: number) => void,
) {
  const { part } = await askSolidWorks('openPart', {});
  const { files } = await askSolidWorks('collect', folderOf(design));
  const kept = [];
  for (const [i, file] of files.entries()) {
    onStep(i, files.length);
    const fileId = await sendFile(file);
    await api(completeUpload, { params: { id: fileId } });
    kept.push({ fileId, role: file.role });
  }
  const from = part?.builtFrom;
  return api(saveDesignVersion, {
    params: { id: design.id },
    body: { note, files: kept, ...(from?.designId === design.id && { proposal: from.proposal }) },
  });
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
