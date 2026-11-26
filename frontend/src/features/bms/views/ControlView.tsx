// 진단 · 제어 보기: 승인 대기 · 설비 진단 · 감사 기록 · 경보 · 시연 탭.

import { useBms } from '../BmsContext';
import { AlarmPanel } from '../components/AlarmPanel';
import { AuditPanel } from '../components/AuditPanel';
import { ControlQueue } from '../components/ControlQueue';
import { DiagnosisPanel } from '../components/DiagnosisPanel';
import { SimulationPanel } from '../components/SimulationPanel';
import type { ControlTab } from '../hooks/useBmsNavigation';

const TABS: readonly (readonly [ControlTab, string])[] = [
  ['queue', '승인 대기'],
  ['diagnosis', '설비 진단'],
  ['history', '감사 기록'],
  ['simulation', '경보 · 시연'],
];

export function ControlView() {
  const { nav, requests } = useBms();
  return (
    <>
      <div className="ab-tabs" role="group" aria-label="진단과 제어 보기">
        {TABS.map(([value, label]) => (
          <button
            key={value}
            aria-pressed={nav.controlView === value}
            onClick={() => nav.setControlView(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {nav.controlView === 'queue' && <QueueTab />}
      {nav.controlView === 'diagnosis' && <DiagnosisTab />}
      {nav.controlView === 'history' && (
        <div id="bms-audit">
          <AuditPanel requests={requests} />
        </div>
      )}
      {nav.controlView === 'simulation' && <SimulationTab />}
    </>
  );
}

function QueueTab() {
  const { requests, control, floors, nav } = useBms();
  return (
    <ControlQueue
      requests={requests}
      state={control.list.status}
      error={control.list.status === 'error' ? control.list.message : null}
      notice={control.notice}
      floors={floors}
      tab={nav.queueTab}
      onTabChange={nav.setQueueTab}
      highlightId={nav.highlightId}
      onDecide={control.decide}
      onRetry={control.retry}
      onDismissNotice={control.dismissNotice}
    />
  );
}

function DiagnosisTab() {
  const { devices, floors, requests, nav } = useBms();
  return (
    <DiagnosisPanel
      devices={devices}
      floors={floors}
      requests={requests}
      onOpenDetail={nav.openDetail}
      onShowQueue={nav.showInQueue}
    />
  );
}

function SimulationTab() {
  const { alarms, floors, acknowledge, sim, devices, snapshot, refreshNow, nav } = useBms();
  return (
    <>
      <AlarmPanel
        alarms={alarms}
        floors={floors}
        onFocusDevice={nav.focusDevice}
        onAcknowledge={acknowledge}
        injectedIds={new Set(sim.injections.keys())}
      />
      <SimulationPanel
        devices={devices}
        readings={new Map((snapshot?.items ?? []).map((d) => [d.id, d.reading]))}
        floors={floors}
        sim={sim}
        enabled
        onApplied={refreshNow}
        onOpenDetail={nav.openDetail}
      />
    </>
  );
}
