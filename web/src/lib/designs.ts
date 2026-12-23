import {
  completeUpload,
  createUpload,
  getDesign,
  getDesignVersionLinks,
  listDesignProjects,
  listDesigns,
  saveDesignVersion,
  type Design,
} from '@coal/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { askSolidWorks } from './solidworks';

export const designKeys = {
  list: (projectId: string) => ['designs', projectId] as const,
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

/**
 * Save to COAL: the add-in saves the open part and makes its STEP, each file goes straight from
 * the designer's computer to storage by a one-time link, and COAL keeps them as a new version.
 */
export async function saveOpenPart(
  design: Design,
  note: string,
  onStep: (done: number, of: number) => void,
) {
  const { part } = await askSolidWorks('openPart', {});
  const { files } = await askSolidWorks('collect', {
    project: design.projectCode,
    design: design.name,
  });
  const kept = [];
  for (const [i, file] of files.entries()) {
    onStep(i, files.length);
    const { file: started, upload } = await api(createUpload, {
      body: { name: file.name, size: file.size, purpose: 'design' },
    });
    await askSolidWorks('upload', { key: file.key, url: upload.url, headers: upload.headers });
    await api(completeUpload, { params: { id: started.id } });
    kept.push({ fileId: started.id, role: file.role });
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
  return askSolidWorks('open', {
    project: design.projectCode,
    design: design.name,
    version,
    files: files.filter((f) => f.role === 'native').map((f) => ({ name: f.name, url: f.link.url })),
  });
}
