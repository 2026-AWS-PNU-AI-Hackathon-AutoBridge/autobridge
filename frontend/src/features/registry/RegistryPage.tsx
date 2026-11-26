import { Link, useParams } from 'react-router';
import { Shell } from '@/shared/ui';
import { DiscoveryPanel } from './components/DiscoveryPanel';
import { ProfileDetail } from './components/ProfileDetail';
import { ProfileList } from './components/ProfileList';

/**
 * 설비 등록부(/registry, /registry/:profileId). 목록 화면은 자동 인식 · 프로파일 목록을, 상세 화면은
 * 프로파일 한 개를 보인다. 목록 쪽은 상세를 볼 때도 숨겨 두기만 해서 입력한 값이 남는다.
 */
export default function RegistryPage() {
  const { profileId } = useParams();
  return (
    <Shell title="설비 등록부">
      {profileId && (
        <Link className="ab-button" to="/registry">
          설비 등록부 목록
        </Link>
      )}
      <div className="ab-registry-overview" hidden={!!profileId}>
        <DiscoveryPanel />
        <ProfileList />
      </div>
      {profileId && <ProfileDetail profileId={profileId} />}
    </Shell>
  );
}
