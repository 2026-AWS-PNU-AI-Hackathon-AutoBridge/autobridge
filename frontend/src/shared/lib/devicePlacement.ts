export type DevicePlacementDraft = {
  jobId: string;
  deviceId: string;
  deviceName: string;
  floor: string;
  pointLabels: string[];
  x: number | null;
  y: number | null;
};

/** 저장소에서 꺼낸 값이 위치 초안 모양인지. 사용자가 저장소 값을 바꿀 수 있으므로 쓰기 전에 확인한다 */
export function isPlacementDraft(value: unknown): value is DevicePlacementDraft {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  const coord = (c: unknown) => c === null || (typeof c === 'number' && c >= 0 && c <= 100);
  return (
    typeof v.jobId === 'string' &&
    typeof v.deviceId === 'string' &&
    typeof v.deviceName === 'string' &&
    typeof v.floor === 'string' &&
    Array.isArray(v.pointLabels) &&
    v.pointLabels.every((label) => typeof label === 'string') &&
    coord(v.x) &&
    coord(v.y)
  );
}

/** 저장소 값 → 위치 초안. 없거나 모양이 틀리면 null */
function parseDraft(value: string | null): DevicePlacementDraft | null {
  if (!value) return null;
  const parsed: unknown = JSON.parse(value);
  return isPlacementDraft(parsed) ? parsed : null;
}

const KEY_PREFIX = 'autobridge.device-placement.';
const BMS_KEY_PREFIX = 'autobridge.bms-placement.';

/** BMS 설비 링크. /bms?device=…&floor=… 로 들어오면 BMS 화면이 그 설비 상세를 연다. 설비 ID가 없으면 /bms */
export function bmsDeviceHref(deviceId?: string | null, floor?: string | null): string {
  if (!deviceId) return '/bms';
  const params = new URLSearchParams({ device: deviceId });
  if (floor) params.set('floor', floor);
  return `/bms?${params.toString()}`;
}

export function readDevicePlacement(jobId: string): DevicePlacementDraft | null {
  try {
    return parseDraft(sessionStorage.getItem(KEY_PREFIX + jobId));
  } catch {
    return null;
  }
}

export function writeDevicePlacement(draft: DevicePlacementDraft): void {
  sessionStorage.setItem(KEY_PREFIX + draft.jobId, JSON.stringify(draft));
}

export function clearDevicePlacement(jobId: string): void {
  sessionStorage.removeItem(KEY_PREFIX + jobId);
}

export function writeBmsPlacement(draft: DevicePlacementDraft): void {
  sessionStorage.setItem(BMS_KEY_PREFIX + draft.deviceId, JSON.stringify(draft));
}

export function readBmsPlacement(deviceId: string): DevicePlacementDraft | null {
  try {
    return parseDraft(sessionStorage.getItem(BMS_KEY_PREFIX + deviceId));
  } catch {
    return null;
  }
}
