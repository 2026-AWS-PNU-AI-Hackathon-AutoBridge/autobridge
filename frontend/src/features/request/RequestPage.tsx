import { useState } from 'react';
import { flushSync } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router';
import { queryKeys } from '@/shared/api/client';
import { useDevices } from '@/shared/api/queries';
import { useCreateJob } from '@/shared/api/queries/useCreateJob';
import { Shell } from '@/shared/ui';
import type { JobCreate, Schema } from '@/types/api';
import { transcribeVoice } from './api/requests';
import { ConnectionFields } from './components/ConnectionFields';
import { DeviceFields } from './components/DeviceFields';
import { ManualUpload } from './components/ManualUpload';
import { RequestSummary } from './components/RequestSummary';
import { RequestText } from './components/RequestText';
import { useManualUpload } from './hooks/useManualUpload';
import { useRequestForm } from './hooks/useRequestForm';
import { useVoiceRequest } from './hooks/useVoiceRequest';
import { FIELD_ID, firstInvalid, missingLabels, requestErrors } from './lib/validation';

/** 제조사 · 모델은 앞뒤 공백을 지우고, 비었으면 null(서버는 빈 값으로 둔다) */
function bodyOf(input: JobCreate): JobCreate {
  return {
    ...input,
    device: {
      ...input.device,
      vendor: input.device.vendor?.trim() || null,
      model: input.device.model?.trim() || null,
    },
  };
}

/**
 * 연동 요청(A1 업로드 → A2 해석 → A4 작업 생성). 화면은 조립만 하고, 입력 상태는 useRequestForm,
 * 업로드는 useManualUpload, 음성 요청은 useVoiceRequest가 맡는다. 성공하면 처리 진행(/jobs/:id)으로 간다.
 */
export default function RequestPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const location = useLocation();
  const devices = useDevices();
  const form = useRequestForm(
    (location.state as { connection?: Schema<'Connection'> } | null)?.connection,
  );
  const { input, change } = form;
  const upload = useManualUpload();
  const [file, setFile] = useState<File | null>(null);
  const voice = useVoiceRequest(
    (audio) =>
      void upload.upload(audio, 'audio', {
        onUploaded: async (audioKey) => {
          const result = await transcribeVoice(audioKey);
          change({ request: result.text, source: 'voice' });
        },
      }),
    upload.setError,
  );
  const create = useCreateJob();
  // 한 번 "연동 시작"을 누른 뒤부터 칸마다 오류를 보인다(고치는 대로 사라진다)
  const [attempted, setAttempted] = useState(false);
  const formState = {
    interpretationComplete: form.interpretationComplete,
    uploading: upload.uploading,
    recording: voice.recording,
  };
  const errors = attempted ? requestErrors(input, formState) : {};
  const ready =
    !missingLabels(input, form.interpretationComplete).length &&
    form.interpretationComplete &&
    !upload.uploading &&
    !voice.recording;

  function uploadManual(picked: File) {
    void upload.upload(picked, 'manual', {
      onStart: () => {
        setFile(picked);
        change({ docKey: '' });
      },
      onUploaded: (docKey) => change({ docKey }),
    });
  }

  async function submit() {
    const invalid = firstInvalid(requestErrors(input, formState));
    if (invalid) {
      // 오류 문장을 먼저 그린 뒤 첫 칸으로 옮겨야 화면 낭독기가 칸과 오류를 함께 읽는다
      flushSync(() => setAttempted(true));
      document.getElementById(FIELD_ID[invalid])?.focus();
      return;
    }
    try {
      const result = await create.mutateAsync({ body: bodyOf(input), key: form.key.get() });
      form.key.reset();
      queryClient.setQueryData(queryKeys.submittedInput(result.jobId), structuredClone(input));
      navigate('/jobs/' + result.jobId);
    } catch {
      // 아래 요약 영역의 ErrorBox가 create.error를 보인다
    }
  }

  return (
    <Shell title="연동 요청">
      <div className="ab-requestgrid">
        <div className="ab-requestform">
          <DeviceFields
            device={input.device}
            onChange={(device) => change({ device })}
            errors={errors}
            duplicate={!!devices.data?.items.some((d) => d.name === input.device.name)}
          />
          <section className="ab-card" aria-labelledby="request-document-title">
            <h2 id="request-document-title">
              <span className="ab-block-number">02</span>문서 · 연동 요청
            </h2>
            <ManualUpload
              file={file}
              percent={upload.percent}
              uploading={upload.uploading}
              uploaded={!!input.docKey}
              error={upload.error}
              errors={errors}
              onPick={uploadManual}
              onReject={upload.setError}
              onRemove={() => {
                setFile(null);
                change({ docKey: '' });
              }}
              onRetry={uploadManual}
            />
            <RequestText
              value={input.request}
              onChange={(request) => change({ request })}
              onConfirm={() => form.confirmRequest(upload.uploading || voice.recording)}
              confirmError={form.requestError}
              canConfirm={
                !!input.docKey && !!input.request.trim() && !upload.uploading && !voice.recording
              }
              uploading={upload.uploading}
              recording={voice.recording}
              onToggleVoice={() => void voice.toggle()}
              errors={errors}
            />
          </section>
          <ConnectionFields
            input={input}
            change={change}
            errors={errors}
            defaults={form.result?.defaults ?? undefined}
            defaultsApplied={form.defaultsApplied}
            onApplyDefaults={form.applyDefaults}
          />
        </div>
        <RequestSummary
          form={form}
          errors={errors}
          ready={ready}
          submitting={create.isPending}
          submitError={create.error}
          onSubmit={() => void submit()}
        />
      </div>
    </Shell>
  );
}
