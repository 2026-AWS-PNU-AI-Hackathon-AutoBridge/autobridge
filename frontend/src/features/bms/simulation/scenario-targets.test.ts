import { describe, expect, it } from 'vitest';
import type { DeviceSummary } from '../types';
import { scenarioTargets } from './scenario-targets';

const dev = (
  id: string,
  floorId: string,
  status: DeviceSummary['status'] = 'normal',
): DeviceSummary => ({ id, name: id, kind: 'power-meter', floorId, location: '', status });

describe('시연 빠른 시나리오 대상', () => {
  it('온라인 전력미터를 층별로 나눠 맡긴다(통신 끊김 제외)', () => {
    const devices = [
      dev('dev_3a', '3F'),
      dev('dev_2a', '2F'),
      dev('dev_2b', '2F'),
      dev('dev_3off', '3F', 'offline'),
      dev('dev_3b', '3F', 'warning'),
    ];
    expect(scenarioTargets(4, devices)).toEqual(['dev_2a', 'dev_3a', 'dev_2b', 'dev_3b']);
  });

  it('미터가 시나리오보다 적으면 다시 쓰고, 하나도 없으면 null', () => {
    expect(scenarioTargets(3, [dev('dev_1', '1F')])).toEqual(['dev_1', 'dev_1', 'dev_1']);
    expect(scenarioTargets(2, [dev('dev_off', '1F', 'offline')])).toEqual([null, null]);
  });
});
