// 제어 제안 화면 모델(model/control.ts가 E3에서 만든다). 실제 장비 명령은 서버 승인(E4) 뒤 Device Shadow로만 전달된다.

/** 계약 E3의 Modbus 쓰기 명령 */
export type ControlCommand = {
  type: 'modbus.write';
  name: string;
  register: number;
  address: number;
  fc: number;
  value: number;
};

/**
 * closed = 서버 대기 목록(E3)에서 빠졌지만 이 화면이 결과를 모르는 상태
 * (다른 곳에서 처리됐거나 서버 쪽에서 만료됨. 계약에 결과를 다시 조회하는 경로가 없다)
 */
export type ControlRequestStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'closed';

export type ControlRequest = {
  id: string;
  /** diagnosis = 운영 Agent(진단)가 만든 제안 / manual = 사람이 만든 제안 */
  origin: 'manual' | 'diagnosis';
  diagnosisRef: string | null;
  /** E4에 함께 보내는 현행 버전. 서버가 주지 않으면 null */
  version: number | null;
  deviceId: string;
  deviceName: string;
  floorId: string;
  command: ControlCommand;
  /** 제안 이유 */
  reason: string;
  /** 실행하면 생기는 영향(계약 E3 impact, 예: "최대 수요전력 기록만 0. 누적 전력량은 그대로") */
  impact: string;
  /** 근거. page = 매뉴얼 쪽 번호(모르면 null) */
  evidence: { text: string; page: number | null }[];
  requestedAt: string;
  /** 승인 권장 마감 (생성 후 30분, E3 expiresAt). 서버가 주지 않으면 null */
  expiresAt: string | null;
  /** 서버 감사 기록(계약 E3 audit[]). 없으면 빈 목록 */
  audit: { ts: string; actor: string; action: string; detail: string | null }[];
  status: ControlRequestStatus;
  decidedAt: string | null;
  /** 서버 실행 상태. not-connected = 아직 실행하지 않음(대기 · 거절) */
  execution: 'not-connected' | 'queued' | 'done' | 'failed';
  /** 위험 등급. 서버가 주지 않으면 null(화면에 "위험도 미정") */
  risk: 'low' | 'medium' | 'high' | null;
};
