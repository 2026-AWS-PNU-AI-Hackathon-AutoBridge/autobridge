import { Notice } from '@/shared/ui';
import type { JobCreate } from '@/types/api';
import type { FieldErrors } from '../lib/validation';
import { RequiredField } from './FieldError';

type Device = JobCreate['device'];

/** 01 설비 정보: 이름 · 층(필수), 제조사 · 모델(선택) */
export function DeviceFields({
  device,
  onChange,
  errors,
  duplicate,
}: {
  device: Device;
  onChange: (device: Device) => void;
  errors: FieldErrors;
  /** 같은 표시 이름의 설비가 이미 있는지(C1) */
  duplicate: boolean;
}) {
  return (
    <section className="ab-card ab-request-device" aria-labelledby="request-device-title">
      <h2 id="request-device-title">
        <span className="ab-block-number">01</span>설비 정보
      </h2>
      <p className="ab-muted">* 표시는 꼭 채워야 하는 칸입니다.</p>
      <div className="ab-fields">
        <RequiredField field="deviceName" label="설비 이름" errors={errors}>
          {(props) => (
            <input
              {...props}
              value={device.name}
              onChange={(e) => onChange({ ...device, name: e.target.value })}
              placeholder="PM-01"
            />
          )}
        </RequiredField>
        <RequiredField field="floor" label="층" errors={errors}>
          {(props) => (
            <input
              {...props}
              value={device.floor}
              onChange={(e) => onChange({ ...device, floor: e.target.value })}
              placeholder="예: 3F, B1"
            />
          )}
        </RequiredField>
        {/* 계약 A4 device.vendor · model (선택) — 프로파일 · 등록부 · 설비 목록의 제조사 · 모델이 된다 */}
        <label>
          제조사
          <input
            value={device.vendor ?? ''}
            onChange={(e) => onChange({ ...device, vendor: e.target.value || null })}
            placeholder="선택 · 예: LS ELECTRIC"
            maxLength={100}
          />
        </label>
        <label>
          모델
          <input
            value={device.model ?? ''}
            onChange={(e) => onChange({ ...device, model: e.target.value || null })}
            placeholder="선택 · 예: GIMAC1000"
            maxLength={100}
          />
        </label>
      </div>
      {duplicate && <Notice>같은 표시 이름의 설비가 있습니다.</Notice>}
    </section>
  );
}
