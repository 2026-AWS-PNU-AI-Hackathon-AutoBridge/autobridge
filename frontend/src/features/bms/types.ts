// BMS 화면에서 쓰는 뷰 모델 타입. 계약 응답(생성 타입)에서 이 모양으로 바꾸는 일은 model/ 폴더가 한다.

/** 정상(초록) / 경보(노랑) / 통신 끊김(회색) / 값 이상(빨강) */
export type DeviceStatus = 'normal' | 'warning' | 'offline' | 'fault';

export type FloorConfig = {
  /** 설비 데이터의 floorId와 일치하는 키 (예: "1F", "B1") */
  id: string;
  /** 정렬용 층 번호. 지하층은 음수(B1 = -1). */
  level: number;
  label: string;
  usage: string;
  /** 화면 표현용 층 종류(선택). 없으면 일반층으로 그린다. 옥상은 유리벽 대신 난간으로 그린다. */
  kind?: 'basement' | 'ground' | 'office' | 'roof';
};

/** 설비 종류. 계약 C1의 설비는 모두 전력미터다. 계약에 종류가 늘면 여기에 더한다 */
export type DeviceKind = 'power-meter';

/** 경보 확인 기록 (계약 C1 alarmAck · E7) */
export type AlarmAck = { by: string; at: string; note: string | null };

/** 평면도 위 위치 (계약 C1 location · C6). x · y는 평면도 너비 · 높이에 대한 0~1 비율 */
export type DevicePosition = { floor: string; x: number; y: number };

export type DeviceSummary = {
  id: string;
  name: string;
  kind: DeviceKind;
  floorId: string;
  location: string;
  status: DeviceStatus;
  /** 저장된 평면 위치(C1 location). 없으면 화면이 자동 배치한다 */
  position?: DevicePosition | null;
  /** 마지막 경보 확인(C1 alarmAck) */
  alarmAck?: AlarmAck | null;
};

export type MeterReading = {
  kind: 'power-meter';
  voltageV: number | null;
  currentA: number | null;
  powerKw: number | null;
  energyKwh: number | null;
  /** ISO 8601. 값을 한 번도 받지 못했으면 null */
  measuredAt: string | null;
};

export type DeviceReading = MeterReading;

export type DeviceWithReading = DeviceSummary & {
  reading: DeviceReading | null;
};

/** 층 평면 배치. 좌표는 모두 0~100 (x: 왼쪽→오른쪽, y: 앞→뒤) */
export type FloorRoom = {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 이름표 위치(0~100). 생략하면 방 중앙. 설비 핀과 겹칠 때 별도로 지정한다. */
  labelPosition?: { x: number; y: number };
  /** core = 계단·승강기 등 공용부 */
  kind?: 'room' | 'core';
};

export type FloorLayout = {
  rooms: readonly FloorRoom[];
  /** 수직 전기 샤프트(간선)가 이 층을 지나는 자리(0~100). 없으면 그리지 않는다. */
  riser?: { x: number; y: number };
};
