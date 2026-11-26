import { useMutation } from '@tanstack/react-query';
import { client, request } from '@/shared/api/client';
import { createZip, downloadBlob, type DownloadArtifact } from '@/shared/lib/downloads';
export function useDownloads(jobId: string) {
  return useMutation({
    mutationFn: async (name?: string) => {
      const list = () =>
        request((signal) =>
          client.GET('/v1/jobs/{jobId}/artifacts', { params: { path: { jobId } }, signal }),
        );
      let manifest = await list();
      const selected = name ? manifest.items.filter((i) => i.fileName === name) : manifest.items;
      const files: DownloadArtifact[] = [];
      for (const item of selected) {
        let response = await fetch(item.url);
        if (response.status === 403) {
          manifest = await list();
          // 같은 종류의 파일이 여럿일 수 있어 이름으로 찾는다
          const refreshed = manifest.items.find((f) => f.fileName === item.fileName);
          if (refreshed) response = await fetch(refreshed.url);
        }
        if (!response.ok)
          throw Error('다운로드 주소가 만료되었거나 파일을 받을 수 없습니다. 다시 시도해 주세요.');
        const data = await response.arrayBuffer();
        files.push({
          name: item.fileName,
          title: item.kind,
          description: '',
          mime: response.headers.get('Content-Type') ?? 'application/octet-stream',
          content: new Uint8Array(data),
        });
      }
      if (!files.length) throw Error('다운로드할 산출물이 없습니다.');
      const [file] = files;
      if (name && file) downloadBlob(new Blob([file.content], { type: file.mime }), file.name);
      else
        downloadBlob(
          new Blob([createZip(files)], { type: 'application/zip' }),
          'autobridge-artifacts.zip',
        );
    },
  });
}
