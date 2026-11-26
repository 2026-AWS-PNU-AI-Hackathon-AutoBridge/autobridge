import { useState } from 'react';
import { initialConnection } from '@/shared/lib/connection';
import { useIdempotencyKey } from '@/shared/hooks/useIdempotencyKey';
import type { JobCreate, Schema } from '@/types/api';
import { useInterpretation } from '../api/useInterpretation';
import {
  BASE_CHOICES,
  VOLT_KIND_QUESTION,
  candidatesOf,
  isVoltage,
  questionsOf,
} from '../lib/interpretation';

const PARITIES = ['none', 'even', 'odd'] as const;
type Parity = (typeof PARITIES)[number];

/** A2 defaults.parity(문자열) → 연결 설정 패리티. 모르는 값이면 비워 둔다 */
function parityOf(value: string | null): Parity | null {
  return PARITIES.find((p) => p === value) ?? null;
}

function initialInput(connection: Schema<'Connection'> | undefined): JobCreate {
  return {
    docKey: '',
    request: '',
    wanted: [],
    targetBms: 'c',
    device: { name: '', site: 'main', floor: '3F', deviceId: null },
    connection: connection ?? initialConnection,
    answers: [],
    mode: 'fresh',
    source: 'web',
  };
}

/**
 * 연동 요청 폼 상태: 입력(A4 JobCreate), 요청 확정 → A2 해석, 후보 포인트 · 되묻기 답, 매뉴얼 기본값.
 * 요청 문장이나 문서가 바뀌면 확정 · 고른 값 · 답을 비운다. 입력이 바뀌면 멱등 키도 새로 받는다.
 */
export function useRequestForm(connection?: Schema<'Connection'>) {
  const key = useIdempotencyKey();
  const [input, setInput] = useState<JobCreate>(() => initialInput(connection));
  const [confirmation, setConfirmation] = useState<{ docKey: string; request: string } | null>(
    null,
  );
  const [requestError, setRequestError] = useState('');
  const [defaultsApplied, setDefaultsApplied] = useState(false);

  const confirmedRequest =
    confirmation?.docKey === input.docKey && confirmation?.request === input.request.trim()
      ? confirmation.request
      : '';
  const interpretation = useInterpretation(input.docKey, confirmedRequest);
  const interpretationComplete =
    !!confirmedRequest && interpretation.isSuccess && !interpretation.isFetching;
  const result = interpretationComplete ? interpretation.data : undefined;
  // 새 해석 결과가 오면 후보 포인트 중 추천(recommended)을 미리 켠다
  const [appliedResult, setAppliedResult] = useState(result);
  if (result !== appliedResult) {
    setAppliedResult(result);
    if (result)
      setInput((previous) => ({
        ...previous,
        wanted: candidatesOf(result)
          .filter((p) => p.recommended)
          .map((p) => p.pointId),
        answers: [],
      }));
  }
  const chips = result ? candidatesOf(result) : BASE_CHOICES;
  const hasVoltage = input.wanted.some(isVoltage);
  // 서버가 낸 질문만 그린다. 전압 종류 질문은 전압 포인트를 켰을 때만 의미가 있다
  const questions = !result
    ? []
    : questionsOf(result).filter((q) => q.questionId !== VOLT_KIND_QUESTION || hasVoltage);
  const unanswered = questions.filter(
    (q) => !input.answers.some((a) => a.questionId === q.questionId),
  ).length;

  function change(value: Partial<JobCreate>) {
    const invalidatesRequest = value.request !== undefined || value.docKey !== undefined;
    if (invalidatesRequest) {
      setConfirmation(null);
      setRequestError('');
      setDefaultsApplied(false);
    }
    setInput((p) => ({
      ...p,
      ...value,
      ...(invalidatesRequest ? { answers: [], wanted: [] } : {}),
    }));
    key.reset();
  }

  function answer(questionId: string, value: string) {
    const rest = input.answers.filter((a) => a.questionId !== questionId);
    change({ answers: value ? [...rest, { questionId, value }] : rest });
  }

  /** 후보 칩을 켜고 끈다. 전압을 모두 끄면 전압 종류 답도 지운다 */
  function toggleWanted(id: string) {
    const on = input.wanted.includes(id);
    const dropVolt = on && isVoltage(id) && !input.wanted.some((x) => x !== id && isVoltage(x));
    change({
      wanted: on ? input.wanted.filter((x) => x !== id) : [...input.wanted, id],
      ...(dropVolt
        ? { answers: input.answers.filter((a) => a.questionId !== VOLT_KIND_QUESTION) }
        : {}),
    });
  }

  /** 요청 확정: 업로드 · 녹음 중이면 무시, 문장 · 문서가 없으면 이유를 남긴다 */
  function confirmRequest(busy: boolean) {
    if (busy) return;
    if (!input.request.trim()) {
      setRequestError('원하는 연동 요청을 먼저 작성해 주세요.');
      return;
    }
    if (!input.docKey) {
      setRequestError('매뉴얼 업로드가 완료된 뒤 요청을 확정해 주세요.');
      return;
    }
    setRequestError('');
    setConfirmation({ docKey: input.docKey, request: input.request.trim() });
  }

  /** 매뉴얼이 알려 준 통신 기본값(A2 defaults)을 연결 설정에 채운다 */
  function applyDefaults() {
    const d = result?.defaults;
    if (!d) return;
    change({
      connection: {
        ...input.connection,
        baud: d.baud,
        parity: parityOf(d.parity),
        slaveId: d.slaveId,
      },
    });
    setDefaultsApplied(true);
  }

  return {
    input,
    change,
    answer,
    toggleWanted,
    confirmRequest,
    applyDefaults,
    defaultsApplied,
    requestError,
    confirmedRequest,
    interpretation,
    interpretationComplete,
    result,
    chips,
    questions,
    unanswered,
    key,
  };
}

export type RequestForm = ReturnType<typeof useRequestForm>;
