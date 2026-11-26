import { formatBytes } from '@/shared/lib/artifactPreview';
import { Button, DataTable, Empty, ErrorBox, Loading, Notice } from '@/shared/ui';
import type { Schema } from '@/types/api';
import { useArtifactPreview } from '../api/useArtifactPreview';

type ArtifactList = Schema<'ArtifactList'>;

/** 승인 전에 보일 산출물 이름(승인 뒤에는 B4 목록의 실제 이름) */
const DEFAULT_NAMES = ['profile.json', 'points.csv', 'bacnet_objects.csv'];

/** 고른 파일의 미리보기: CSV는 표, 이진 파일은 정보 표, 글은 앞부분 */
function Preview({
  jobId,
  approved,
  manifest,
  name,
}: {
  jobId: string;
  approved: boolean;
  manifest: { data?: ArtifactList; isPending: boolean; error: unknown; refetch: () => unknown };
  name: string | undefined;
}) {
  const item = manifest.data?.items.find((a) => a.fileName === name);
  const preview = useArtifactPreview(jobId, item, approved);
  if (!approved)
    return <Empty>최종 승인 뒤 서버가 만든 산출물 파일을 여기에서 볼 수 있습니다.</Empty>;
  if (manifest.isPending || preview.isPending) return <Loading />;
  if (manifest.error || preview.error)
    return (
      <ErrorBox
        error={manifest.error || preview.error}
        retry={() => (manifest.error ? manifest.refetch() : preview.refetch())}
      />
    );
  const data = preview.data;
  if (!item || !data) return <Empty>이 작업의 산출물 목록에 {name} 파일이 없습니다.</Empty>;
  if (data.kind === 'csv')
    return (
      <>
        <DataTable label={`${name} 미리보기`} headers={data.headers} rows={data.rows} />
        {data.total > data.rows.length && (
          <p>
            전체 {data.total}줄 중 앞 {data.rows.length}줄만 표시합니다.
          </p>
        )}
      </>
    );
  if (data.kind === 'file')
    return (
      <DataTable
        label="산출물 파일 정보"
        headers={['파일', '종류', '형식', '크기']}
        rows={[[data.fileName, item.kind, data.mime, formatBytes(data.size)]]}
      />
    );
  return (
    <>
      <pre>{data.text}</pre>
      {data.truncated && <p>파일이 커서 앞부분만 표시합니다. 전체는 내려받아 확인해 주세요.</p>}
    </>
  );
}

/** 산출물 미리보기 탭: 파일 고르기 · 미리보기 · 파일별 내려받기 */
export function ArtifactPreviewTab({
  jobId,
  approved,
  manifest,
  fileName,
  onPickFile,
  downloading,
  onDownload,
}: {
  jobId: string;
  approved: boolean;
  manifest: { data?: ArtifactList; isPending: boolean; error: unknown; refetch: () => unknown };
  /** 주소 ?file=로 고른 파일 이름 */
  fileName: string | null;
  onPickFile: (name: string) => void;
  downloading: boolean;
  onDownload: (name: string) => void;
}) {
  const names = manifest.data?.items.map((a) => a.fileName) ?? DEFAULT_NAMES;
  const previewName = fileName ?? names[0];
  return (
    <section className="ab-card ab-preview">
      <h2>산출물 미리보기</h2>
      <div className="ab-chips">
        {names.map((name) => (
          <button key={name} aria-pressed={previewName === name} onClick={() => onPickFile(name)}>
            {name}
          </button>
        ))}
      </div>
      <Preview jobId={jobId} approved={approved} manifest={manifest} name={previewName} />
      <div className="ab-actions">
        {manifest.data?.items.map((a) => (
          <Button key={a.kind} disabled={downloading} onClick={() => onDownload(a.fileName)}>
            ↓ {a.fileName}
          </Button>
        ))}
      </div>
      {!approved && <Notice>최종 승인 후 파일을 내려받을 수 있습니다.</Notice>}
    </section>
  );
}
