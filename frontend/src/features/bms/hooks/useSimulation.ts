import { useSyncExternalStore } from 'react';
import { simStore } from '../simulation/sim-store';
import type { SimState } from '../simulation/sim-types';

/** 시연 주입 상태 구독 */
export function useSimulation(): SimState {
  return useSyncExternalStore(simStore.subscribe, simStore.getState, simStore.getState);
}
