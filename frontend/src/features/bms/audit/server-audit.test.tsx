import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import examples from '@contracts/examples.json';
import type { Schema } from '@/types/api';
import { controlRequestsFromApi } from '../model/control';
import { AuditPanel } from '../components/AuditPanel';
import { controlAuditRows } from '../components/test-dashboard/ControlAuditTimeline';
import type { DeviceSummary } from '../types';
import { auditToCsv, type AuditEntry } from './audit-store';
import { mergeAudit, serverAuditEntries, withDeviceInfo } from './server-audit';

const E3 = examples.public.E3.response as Schema<'ControlList'>;
const deviceId = E3.items[0]!.deviceId;

const devices: DeviceSummary[] = [
  {
    id: deviceId,
    name: 'PM-01',
    kind: 'power-meter',
    floorId: '3F',
    location: '',
    status: 'normal',
  },
];

/** 계약 예시 + 승인 · 쓰기 · 다시 읽기 불일치까지 이어진 서버 기록 */
function requests() {
  const item = structuredClone(E3.items[0]!);
  item.audit = [
    ...item.audit,
    { ts: '2026-11-21T05:31:00Z', actor: 'admin@example.com', action: 'approved', detail: null },
    { ts: '2026-11-21T05:31:02Z', actor: 'gateway', action: 'written', detail: null },
    {
      ts: '2026-11-21T05:31:03Z',
      actor: 'gateway',
      action: 'readback_mismatch',
      detail: '읽은 값 0',
    },
  ] as typeof item.audit;
  return withDeviceInfo(controlRequestsFromApi({ ...E3, items: [item] }), devices);
}

describe('E3 감사 기록(audit[])을 화면 감사 기록에 합치기', () => {
  it('E3에 없는 설비 이름 · 층을 C1 목록으로 채운다', () => {
    const [r] = requests();
    expect(r.deviceName).toBe('PM-01');
    expect(r.floorId).toBe('3F');
  });

  it('서버 action을 화면 동작 · 결과로 바꾸고 최신순으로 둔다', () => {
    const rows = serverAuditEntries(requests());
    expect(rows.map((e) => [e.action, e.result, e.actor])).toEqual([
      ['다시 읽기 불일치', '실패', 'gateway'],
      ['쓰기 완료', '성공', 'gateway'],
      ['승인', '성공', 'admin@example.com'],
      ['제안 등록', '성공', 'ops-agent'],
    ]);
    expect(rows[0].target).toBe(`${E3.items[0].requestId} · PM-01 (3F)`);
    expect(rows[0].detail).toBe('읽은 값 0 · 서버 감사 기록');
    expect(rows.every((e) => e.category === '제어' && e.source === 'server')).toBe(true);
  });

  it('화면 기록과 합쳐 시간순으로 섞는다', () => {
    const local: AuditEntry = {
      id: 1,
      at: Date.parse('2026-11-21T05:30:30Z'),
      category: '진단',
      action: '진단 요청',
      target: 'PM-01',
      detail: '',
      result: '성공',
      actor: '이 브라우저',
    };
    const merged = mergeAudit([local], serverAuditEntries(requests()));
    expect(merged.map((e) => e.action)).toEqual([
      '다시 읽기 불일치',
      '쓰기 완료',
      '승인',
      '진단 요청',
      '제안 등록',
    ]);
  });

  it('⑨ 제어 감사 타임라인은 요청 번호로 묶고 서버 기록이 있으면 자리 표시를 붙이지 않는다', () => {
    const rows = controlAuditRows(serverAuditEntries(requests()));
    expect(rows).toHaveLength(1);
    const [id, g] = rows[0];
    expect(id).toBe(E3.items[0].requestId);
    expect(g.server).toBe(true);
    expect(g.steps.map((s) => [s.label, s.tone])).toEqual([
      ['제안 등록', 'info'],
      ['승인', 'ok'],
      ['쓰기 완료', 'ok'],
      ['다시 읽기 불일치', 'bad'],
    ]);
  });

  it('감사 기록 화면(AuditPanel)에 서버 기록이 보인다', () => {
    render(<AuditPanel requests={requests()} />);
    expect(screen.getByText('다시 읽기 불일치')).toBeInTheDocument();
    expect(screen.getAllByText(`${E3.items[0].requestId} · PM-01 (3F)`).length).toBe(4);
    expect(screen.getByText(/서버 감사 기록 4건/)).toBeInTheDocument();
  });

  it('감사 CSV에 서버 기록(승인 메모 포함)과 출처 칸이 들어간다', () => {
    const item = structuredClone(E3.items[0]!);
    item.audit = [
      ...item.audit,
      { ts: '2026-11-21T05:31:00Z', actor: 'admin@x', action: 'approved', detail: '월 점검' },
    ] as typeof item.audit;
    const server = serverAuditEntries(controlRequestsFromApi({ ...E3, items: [item] }));
    const csv = auditToCsv(server);
    expect(csv).toContain('"출처"');
    expect(csv).toContain('"월 점검 · 서버 감사 기록"');
    expect(csv).toContain('"서버"');
  });

  it('E3에 선택 칸(deviceName · floor · version · expiresAt)이 없어도 읽는다', () => {
    const { deviceName: _n, floor: _f, version: _v, expiresAt: _e, ...old } = E3.items[0]!;
    const [r] = controlRequestsFromApi({ ...E3, items: [old] });
    expect(r).toMatchObject({ deviceName: deviceId, floorId: '', version: null, expiresAt: null });
  });
});
