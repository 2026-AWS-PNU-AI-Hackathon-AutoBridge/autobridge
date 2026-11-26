import { describe, expect, it } from 'vitest';
import { initialConnection } from '@/shared/lib/connection';
import type { JobCreate } from '@/types/api';
import { errorId, firstInvalid, invalidProps, missingLabels, requestErrors } from './validation';

const filled: JobCreate = {
  docKey: 'doc_1',
  request: '전압 연결',
  wanted: ['volt_avg'],
  targetBms: 'c',
  device: { name: 'PM-01', site: 'main', floor: '3F', deviceId: null },
  connection: { ...initialConnection, host: '10.0.0.5' },
  answers: [],
  mode: 'fresh',
  source: 'web',
};
const ready = { interpretationComplete: true, uploading: false, recording: false };

describe('연동 요청 필수 칸 검사', () => {
  it('다 채우면 오류가 없다', () => {
    expect(requestErrors(filled, ready)).toEqual({});
    expect(missingLabels(filled, true)).toEqual([]);
  });

  it('빈 칸마다 오류 문장을 주고, 화면 순서로 첫 칸을 고른다', () => {
    const empty: JobCreate = {
      ...filled,
      docKey: '',
      request: ' ',
      wanted: [],
      device: { ...filled.device, name: '', floor: '' },
      connection: { ...filled.connection, host: '', port: 0 },
    };
    const errors = requestErrors(empty, { ...ready, interpretationComplete: false });
    expect(Object.keys(errors).sort()).toEqual(
      ['deviceName', 'floor', 'host', 'manual', 'port', 'request'].sort(),
    );
    expect(firstInvalid(errors)).toBe('deviceName');
    expect(missingLabels(empty, false)).toEqual(['설비 이름', '층', '매뉴얼 업로드', '요청 문장']);
  });

  it('해석이 끝나지 않았거나 업로드 · 녹음 중이면 그 칸에 알린다', () => {
    expect(requestErrors(filled, { ...ready, interpretationComplete: false }).request).toMatch(
      /요청을 확정/,
    );
    expect(requestErrors(filled, { ...ready, uploading: true }).manual).toMatch(/업로드가 끝난/);
    expect(requestErrors(filled, { ...ready, recording: true }).request).toMatch(/녹음을 끝낸/);
    expect(requestErrors({ ...filled, wanted: [] }, ready).wanted).toMatch(/하나 이상/);
  });

  it('RTU는 IP · 포트를 묻지 않는다', () => {
    const rtu = {
      ...filled,
      connection: { ...filled.connection, transport: 'modbus_rtu' as const, host: '' },
    };
    expect(requestErrors(rtu, ready)).toEqual({});
  });

  it('오류가 있을 때만 aria-invalid와 오류 문장을 잇는다', () => {
    expect(invalidProps('floor', {}, 'help')).toEqual({
      'aria-invalid': undefined,
      'aria-describedby': 'help',
    });
    expect(invalidProps('floor', { floor: 'x' })).toEqual({
      'aria-invalid': true,
      'aria-describedby': errorId('floor'),
    });
  });
});
