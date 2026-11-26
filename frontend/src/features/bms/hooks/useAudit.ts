import { useSyncExternalStore } from 'react';
import { auditStore, type AuditEntry } from '../audit/audit-store';

/** 화면 감사 기록 구독(최신순) */
export function useAudit(): readonly AuditEntry[] {
  return useSyncExternalStore(auditStore.subscribe, auditStore.getEntries);
}
