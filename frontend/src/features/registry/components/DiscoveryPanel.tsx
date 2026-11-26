import { useId, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useRole } from '@/shared/api/queries';
import { useIdempotencyKey } from '@/shared/hooks/useIdempotencyKey';
import { initialConnection } from '@/shared/lib/connection';
import { bmsDeviceHref } from '@/shared/lib/devicePlacement';
import { Button, ErrorBox, Notice } from '@/shared/ui';
import { useIdentify, useRegisterDevice } from '../api/useRegistry';

/**
 * 새 장치 자동 인식(F3) → 맞는 프로파일로 연결(F4). 연결은 관리자 전용이라 멤버에게는 버튼을 끄고
 * 이유를 보인다(서버도 403으로 다시 막는다).
 */
export function DiscoveryPanel() {
  const navigate = useNavigate();
  const { isAdmin, known: roleKnown } = useRole();
  const [connection, setConnection] = useState(initialConnection);
  const [name, setName] = useState('');
  const [floor, setFloor] = useState('2F');
  const key = useIdempotencyKey();
  const identify = useIdentify();
  const register = useRegisterDevice();
  const reasonId = useId();

  async function connect(id: string, version: number) {
    const r = await register.mutateAsync({
      body: { profileId: id, version, name, site: 'main', floor, connection },
      key: key.get(),
    });
    key.reset();
    navigate(bmsDeviceHref(r.deviceId, floor));
  }
  const field = (
    label: string,
    value: string | number,
    set: (v: string) => void,
    type = 'text',
  ) => (
    <label>
      {label}
      <input
        type={type}
        value={value}
        onChange={(e) => {
          set(e.target.value);
          key.reset();
        }}
      />
    </label>
  );
  const memberBlocked = roleKnown && !isAdmin;

  return (
    <details className="ab-card ab-discovery">
      <summary>새 장치 자동 인식</summary>
      <Notice>가상 미터 기준 · 실제 GIMAC 식별 명령 지원은 별도 확인이 필요합니다.</Notice>
      <div className="ab-fields">
        {field('IP / 호스트', connection.host ?? '', (v) =>
          setConnection({ ...connection, host: v }),
        )}
        {field(
          '포트',
          connection.port ?? 5020,
          (v) => setConnection({ ...connection, port: Number(v) }),
          'number',
        )}
        {field('설비 이름', name, setName)}
        {field('층', floor, setFloor)}
      </div>
      <div className="ab-actions">
        <Button
          primary
          disabled={!connection.host || identify.isPending}
          onClick={() => identify.mutate({ body: { connection } })}
        >
          장치 자동 인식
        </Button>
        <Link className="ab-button" to="/request" state={{ connection }}>
          매뉴얼로 새로 연동
        </Link>
      </div>
      <ErrorBox error={identify.error || register.error} />
      {identify.data && (
        <div>
          <p>
            {identify.data.vendor} · {identify.data.model} · {identify.data.method}
          </p>
          {memberBlocked && (
            <p id={reasonId} className="ab-muted">
              관리자만 연결할 수 있습니다. 관리자에게 요청하세요.
            </p>
          )}
          {identify.data.candidates.length ? (
            identify.data.candidates.map((c) => (
              <div className="ab-actions" key={c.profileId}>
                <Link to={'/registry/' + c.profileId}>
                  {c.profileId} · v{c.version}
                </Link>
                <Button
                  disabled={!name.trim() || !isAdmin || register.isPending}
                  aria-describedby={memberBlocked ? reasonId : undefined}
                  onClick={() => connect(c.profileId, c.version).catch(() => {})}
                >
                  이 프로파일로 연결
                </Button>
              </div>
            ))
          ) : (
            <p>맞는 프로파일이 없습니다.</p>
          )}
        </div>
      )}
    </details>
  );
}
