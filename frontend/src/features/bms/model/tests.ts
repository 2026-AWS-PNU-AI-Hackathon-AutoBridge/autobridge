// 시험 · 알림 계약 응답 → 화면 모델: D1 시험 측정 요약 · D2 정기 시험 · E5 알림.

import { NOTIFICATION_TYPES, type NotificationType } from '@/shared/lib/status';
import type { Schema } from '@/types/api';
import type { Notification } from '../notifications/notifications';
import type { Regression, ServerTestSummary } from '../testing/server-tests';
import { known } from './check';

/**
 * D1 시험 측정 숫자. 계약은 작업 수 대신 시험 항목 수(tests)를 준다 — 화면은 "시험 항목"으로 표시한다.
 * reports(작업별 보고서, 최근 순 최대 50개)가 없거나 null이면 빈 목록이다.
 */
export function testSummaryFromApi(summary: Schema<'TestSummary'>): ServerTestSummary {
  const { passed, total } = summary.tests;
  return {
    measured: summary.measured,
    jobsTested: total,
    passed,
    failed: total - passed,
    reports: (summary.reports ?? []).map((r) => ({
      jobId: r.jobId,
      deviceName: r.deviceName ?? null,
      passed: r.result === 'pass',
      checkedAt: r.checkedAt,
      evidenceUrl: r.evidenceUrl ?? null,
    })),
  };
}

/** D2 정기 시험. 계약은 실행 시각 · 통과율 · 실패 목록만 준다 */
export function regressionFromApi(regression: Schema<'Regression'>): Regression {
  return {
    runs: regression.runs.map((run) => ({
      id: run.ts,
      startedAt: run.ts,
      finishedAt: run.ts,
      total: null,
      passed: null,
      failed: run.failed.length,
      passRate: run.passRate,
    })),
    evalScoresAvailable: regression.evalScores.length > 0,
  };
}

/** 계약 E5 type → 화면 알림 종류 */
const NOTIFY_KIND: Record<NotificationType, Notification['kind']> = {
  approval: 'proposed',
  control_approved: 'approved',
  control_rejected: 'rejected',
  alarm: 'alarm',
  job_done: 'job_done',
  job_failed: 'job_failed',
};

/** E5 알림 */
export function notificationsFromApi(list: Schema<'NotificationList'>): Notification[] {
  return list.items.map((item, i) => ({
    id: item.notificationId,
    at: item.ts,
    kind: NOTIFY_KIND[known(NOTIFICATION_TYPES, item.type, `알림(E5) ${i + 1}번째 항목 type`)],
    requestId: null,
    deviceId: item.deviceId,
    jobId: item.jobId,
    linkScreen: item.linkScreen || null,
    message: item.body ? `${item.title} · ${item.body}` : item.title,
  }));
}
