// 경보 확인(E7). POST /devices/{id}/alarm-ack → 서버가 누가 · 언제 · 메모를 저장하고 C1 alarmAck로 보여 준다.

import { postAlarmAck } from '@/features/bms/api/bms';
import type { AlarmAck } from '../types';
import { alarmAckFromApi } from '../model/devices';

/** E7 note 최대 길이 */
export const ACK_NOTE_MAX = 500;

/** 경보 확인. 실패하면 ApiError를 던진다(호출한 쪽이 화면에 알린다) */
export async function ackAlarm(deviceId: string, note: string | null = null): Promise<AlarmAck> {
  const text = note?.trim().slice(0, ACK_NOTE_MAX) || null;
  return alarmAckFromApi(await postAlarmAck(deviceId, text));
}
