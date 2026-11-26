import { useQuery } from '@tanstack/react-query';
import { client, request } from '@/shared/api/client';
import { previewArtifact } from '@/shared/lib/artifactPreview';
import type { Schema } from '@/types/api';

type Artifact = Schema<'ArtifactList'>['items'][number];

/**
 * B4가 준 산출물 파일 하나를 받아 미리보기로 바꾼다. 서명 주소가 만료(403)되면 B4를 한 번 다시 받는다.
 */
export function useArtifactPreview(
  jobId: string,
  artifact: Artifact | undefined,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ['artifact-preview', jobId, artifact?.kind, artifact?.fileName] as const,
    enabled: enabled && !!artifact,
    staleTime: 540000,
    retry: false,
    queryFn: async ({ signal }) => {
      const item = artifact!;
      let response = await fetch(item.url, { signal });
      if (response.status === 403) {
        const manifest = await request(
          (s) =>
            client.GET('/v1/jobs/{jobId}/artifacts', { params: { path: { jobId } }, signal: s }),
          { signal },
        );
        const refreshed = manifest.items.find((f) => f.fileName === item.fileName);
        if (refreshed) response = await fetch(refreshed.url, { signal });
      }
      if (!response.ok)
        throw Error('산출물 파일을 받지 못했습니다. 주소가 만료되었으면 다시 시도해 주세요.');
      return previewArtifact(
        item.fileName,
        response.headers.get('Content-Type') ?? '',
        new Uint8Array(await response.arrayBuffer()),
      );
    },
  });
}
