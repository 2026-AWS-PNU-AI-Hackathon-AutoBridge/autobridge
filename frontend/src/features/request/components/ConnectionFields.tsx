import { Button } from '@/shared/ui';
import type { JobCreate, Schema } from '@/types/api';
import type { FieldErrors } from '../lib/validation';
import { RequiredField } from './FieldError';

type Connection = Schema<'Connection'>;
type Defaults = Schema<'Interpretation'>['defaults'];

const TARGETS: [JobCreate['targetBms'], string][] = [
  ['a', 'A · 같은 프로토콜'],
  ['b', 'B · BACnet만'],
  ['c', 'C · REST API만'],
  ['unknown', '모르겠어요'],
];
const TRANSPORTS: [Connection['transport'], string][] = [
  ['modbus_tcp', 'Modbus TCP'],
  ['modbus_rtu', 'Modbus RTU'],
  ['bacnet_ip', 'BACnet/IP'],
];
const PARITIES = ['none', 'even', 'odd'] as const;

/** 통신 방식별 칸: TCP · BACnet은 IP · 포트, RTU는 속도 · 패리티 */
function LinkFields({
  connection: c,
  set,
  errors,
}: {
  connection: Connection;
  set: (value: Partial<Connection>) => void;
  errors: FieldErrors;
}) {
  if (c.transport === 'modbus_rtu')
    return (
      <>
        <label>
          속도
          <input
            type="number"
            value={c.baud ?? 38400}
            onChange={(e) => set({ baud: Number(e.target.value) })}
          />
        </label>
        <label>
          패리티
          <select
            value={c.parity ?? 'none'}
            onChange={(e) => set({ parity: PARITIES.find((p) => p === e.target.value) ?? 'none' })}
          >
            {PARITIES.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
      </>
    );
  return (
    <>
      <RequiredField field="host" label="IP / 호스트" mark={false} errors={errors}>
        {(props) => (
          <input {...props} value={c.host ?? ''} onChange={(e) => set({ host: e.target.value })} />
        )}
      </RequiredField>
      <RequiredField field="port" label="포트" mark={false} errors={errors}>
        {(props) => (
          <input
            {...props}
            type="number"
            min={1}
            max={65535}
            value={c.port ?? 5020}
            onChange={(e) => set({ port: Number(e.target.value) })}
          />
        )}
      </RequiredField>
    </>
  );
}

/** 03 연결 · 실행 설정: 기존 BMS 연결 방식, 통신 설정, 매뉴얼 기본값, 새로 실행 */
export function ConnectionFields({
  input,
  change,
  errors,
  defaults,
  defaultsApplied,
  onApplyDefaults,
}: {
  input: Pick<JobCreate, 'targetBms' | 'connection' | 'mode'>;
  change: (value: Partial<JobCreate>) => void;
  errors: FieldErrors;
  /** A2가 매뉴얼에서 찾은 통신 기본값. 해석 전이면 없다 */
  defaults: Defaults | undefined;
  defaultsApplied: boolean;
  onApplyDefaults: () => void;
}) {
  const c = input.connection;
  const set = (value: Partial<Connection>) => change({ connection: { ...c, ...value } });
  return (
    <section className="ab-card" aria-labelledby="request-connection-title">
      <h2 id="request-connection-title">
        <span className="ab-block-number">03</span>연결 · 실행 설정
      </h2>
      <p className="ab-muted">요청 확정 전에도 연결 정보를 입력할 수 있어요.</p>
      <h3>기존 BMS 연결 방식</h3>
      <div className="ab-methods">
        {TARGETS.map(([v, l]) => (
          <button
            key={v}
            aria-pressed={input.targetBms === v}
            onClick={() => change({ targetBms: v })}
          >
            {l}
          </button>
        ))}
      </div>
      <div className="ab-fields">
        <label>
          통신 방식
          <select
            value={c.transport}
            onChange={(e) =>
              set({
                transport: TRANSPORTS.find(([t]) => t === e.target.value)?.[0] ?? 'modbus_tcp',
                baud: 38400,
                parity: 'none',
                deviceInstance: 1,
              })
            }
          >
            {TRANSPORTS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <LinkFields connection={c} set={set} errors={errors} />
        {c.transport === 'bacnet_ip' ? (
          <label>
            장치 번호
            <input
              type="number"
              min={0}
              max={4194302}
              value={c.deviceInstance ?? 1}
              onChange={(e) => set({ deviceInstance: Number(e.target.value) })}
            />
          </label>
        ) : (
          <label>
            국번
            <input
              type="number"
              min={1}
              max={247}
              value={c.slaveId ?? 1}
              onChange={(e) => set({ slaveId: Number(e.target.value) })}
            />
          </label>
        )}
        <label>
          읽기 주기 (ms)
          <input
            type="number"
            min={100}
            value={c.pollMs}
            onChange={(e) => set({ pollMs: Number(e.target.value) })}
          />
        </label>
      </div>
      <Button disabled={!defaults} onClick={onApplyDefaults}>
        매뉴얼 기본값 채우기
      </Button>
      {defaultsApplied && (
        <p className="ab-muted">
          근거 p.{defaults?.evidence?.page} · {defaults?.evidence?.text}
        </p>
      )}
      <label className="ab-check">
        <input
          type="checkbox"
          checked={input.mode === 'fresh'}
          onChange={(e) => change({ mode: e.target.checked ? 'fresh' : 'cached' })}
        />
        저장된 결과 쓰지 않고 새로 실행
      </label>
    </section>
  );
}
