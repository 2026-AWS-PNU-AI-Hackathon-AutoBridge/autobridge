import type { JobCreate } from '@/types/api';

/** 연동 요청 폼에서 오류를 붙일 수 있는 칸 */
export type FieldName = 'deviceName' | 'floor' | 'manual' | 'request' | 'host' | 'port' | 'wanted';
export type FieldErrors = Partial<Record<FieldName, string>>;

/** 칸 → 화면 요소 id. 화면에 나오는 순서이고, 오류가 나면 이 순서로 첫 칸에 포커스를 준다 */
export const FIELD_ID: Record<FieldName, string> = {
  deviceName: 'request-device-name',
  floor: 'request-device-floor',
  manual: 'request-file',
  request: 'request-text',
  host: 'request-host',
  port: 'request-port',
  wanted: 'request-wanted',
};

/** 오류 문장 요소 id. 칸의 aria-describedby가 가리킨다 */
export const errorId = (field: FieldName) => `${FIELD_ID[field]}-error`;

export type FormState = {
  interpretationComplete: boolean;
  uploading: boolean;
  recording: boolean;
};

/** "연동 시작"을 눌렀을 때 칸마다 무엇이 빠졌는지 */
export function requestErrors(input: JobCreate, state: FormState): FieldErrors {
  const errors: FieldErrors = {};
  if (!input.device.name.trim()) errors.deviceName = '설비 이름을 입력해 주세요.';
  if (!input.device.floor.trim()) errors.floor = '층을 입력해 주세요.';
  if (state.uploading) errors.manual = '매뉴얼 업로드가 끝난 뒤 시작해 주세요.';
  else if (!input.docKey) errors.manual = '매뉴얼 파일을 올려 주세요.';
  if (state.recording) errors.request = '음성 녹음을 끝낸 뒤 시작해 주세요.';
  else if (!input.request.trim()) errors.request = '원하는 연동 요청을 작성해 주세요.';
  else if (input.docKey && !state.interpretationComplete)
    errors.request = '요청을 확정하고(Enter 또는 ‘요청 확정’) 해석이 끝나기를 기다려 주세요.';
  const c = input.connection;
  if (c.transport !== 'modbus_rtu') {
    if (!c.host?.trim()) errors.host = 'IP 또는 호스트를 입력해 주세요.';
    if (!c.port || c.port < 1 || c.port > 65535)
      errors.port = '포트는 1~65535 사이로 입력해 주세요.';
  }
  if (state.interpretationComplete && !input.wanted.length)
    errors.wanted = '연결할 값을 하나 이상 골라 주세요.';
  return errors;
}

/** 오류가 있는 칸 중 화면에서 가장 앞에 있는 칸 */
export function firstInvalid(errors: FieldErrors): FieldName | null {
  return (Object.keys(FIELD_ID) as FieldName[]).find((f) => errors[f]) ?? null;
}

/** 아래 요약 줄의 "필수: …" 목록 */
export function missingLabels(input: JobCreate, interpretationComplete: boolean): string[] {
  return [
    !input.device.name.trim() ? '설비 이름' : '',
    !input.device.floor.trim() ? '층' : '',
    !input.docKey ? '매뉴얼 업로드' : '',
    !input.request.trim() ? '요청 문장' : '',
    interpretationComplete && !input.wanted.length ? '요청 값' : '',
  ].filter(Boolean);
}

/** 오류가 있으면 aria-invalid · aria-describedby를 단다. help는 늘 이어 둘 설명 요소 id */
export function invalidProps(field: FieldName, errors: FieldErrors, help?: string) {
  const invalid = !!errors[field];
  const describedBy = [invalid ? errorId(field) : '', help ?? ''].filter(Boolean).join(' ');
  return {
    'aria-invalid': invalid || undefined,
    'aria-describedby': describedBy || undefined,
  } as const;
}
