export interface paths {
  '/v1/uploads': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** 매뉴얼 · 음성을 올릴 주소 받기 */
    post: operations['A1'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/requests/interpret': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** 요청 이해 + 문서 종류 판별 */
    post: operations['A2'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/voice': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** 음성을 글자로 */
    post: operations['A3'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/jobs': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 작업 목록 */
    get: operations['A7'];
    put?: never;
    /** 연동 작업 시작 */
    post: operations['A4'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/jobs/{jobId}': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 작업 진행 · 결과 */
    get: operations['A5'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/jobs/{jobId}/trace': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** Agent 수리 기록 */
    get: operations['A6'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/jobs/{jobId}/points/{pointId}/evidence': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 근거 원문 */
    get: operations['B1'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/jobs/{jobId}/review': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** 확인 · 수정 */
    post: operations['B2'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/jobs/{jobId}/approve': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /**
     * 승인 → 현장 연결
     * @description 관리자(admin)만. member는 403 FORBIDDEN
     */
    post: operations['B3'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/jobs/{jobId}/artifacts': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 산출물 4종 */
    get: operations['B4'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/devices': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 설비 목록 */
    get: operations['C1'];
    put?: never;
    /**
     * 등록부 프로파일로 연결
     * @description 관리자(admin)만. member는 403 FORBIDDEN
     */
    post: operations['F4'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/devices/{deviceId}/points': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 최신 값 */
    get: operations['C2'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/devices/{deviceId}/history': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 그래프 기록 */
    get: operations['C3'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/twin/{deviceId}': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /**
     * 가상 미터 상태
     * @description 역할: operator · admin. 가상 미터가 아닌 설비는 409. desired가 없으면 desired.volt는 reported 값(없으면 409)
     */
    get: operations['C7'];
    /**
     * 가상 미터 조작 (시연용)
     * @description 역할: operator · admin. v1.6: alarmBits(30527번 칸 값) · rampMs(서서히) · reset(원래 값으로) 추가. reset인데 가상 미터가 기준 전압을 아직 알리지 않았으면 409
     */
    put: operations['C4'];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/devices/{deviceId}/faults': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** 고장 넣고 시험 */
    post: operations['C5'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/devices/{deviceId}/location': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    /**
     * 설비 위치 저장 (평면도)
     * @description 역할: operator · admin. 같은 값으로 다시 보내도 결과가 같다(PUT).
     */
    put: operations['C6'];
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/tests/summary': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 시험 측정 숫자 */
    get: operations['D1'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/tests/regression': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 정기 시험 · Agent 평가 */
    get: operations['D2'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/chat': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** Agent에게 질문 · 요청 */
    post: operations['E1'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/devices/{deviceId}/diagnosis': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /**
     * 최근 진단 리포트
     * @description 진단 기록이 없으면 404 NOT_FOUND
     */
    get: operations['E2'];
    put?: never;
    /**
     * 새 진단 시작
     * @description 역할: operator · admin. 운영 Agent 진단 작업(type=diagnosis)을 만든다. A5로 진행을 보고, 끝나면 E2가 새 리포트를 준다.
     */
    post: operations['E6'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/devices/{deviceId}/alarm-ack': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /**
     * 경보 확인
     * @description 역할: operator · admin. 누가 언제 확인했는지 저장하고 C1 alarmAck로 보여 준다. 다시 확인하면 덮어쓴다.
     */
    post: operations['E7'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/control-requests': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 제어 제안 · 결과 · 감사 기록 */
    get: operations['E3'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/control-requests/{requestId}/decision': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /**
     * 승인 · 거절 · (시연) 승인 없이 실행
     * @description 관리자(admin)만. member는 403 FORBIDDEN
     */
    post: operations['E4'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/notifications': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 알림 */
    get: operations['E5'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/registry': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 등록부 */
    get: operations['F1'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/registry/{profileId}': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 프로파일 상세 */
    get: operations['F2'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/devices/identify': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** 장치 자동 인식 */
    post: operations['F3'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/me': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 내 정보 */
    get: operations['G1'];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  '/v1/auth/logout': {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** 로그아웃 */
    post: operations['G2'];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
}
export type webhooks = Record<string, never>;
export interface components {
  schemas: {
    /** @description RFC 9457 Problem Details with application code and request ID */
    Problem: {
      type: string;
      title: string;
      /** Format: int32 */
      status: number;
      detail: string;
      instance: string;
      /** @enum {string} */
      code:
        | 'VALIDATION_FAILED'
        | 'NOT_FOUND'
        | 'CONFLICT'
        | 'REVIEW_NOT_DONE'
        | 'UNAUTHENTICATED'
        | 'FORBIDDEN'
        | 'NOT_APPROVED'
        | 'COMMAND_NOT_ALLOWED'
        | 'DEVICE_OFFLINE'
        | 'IDEMPOTENCY_CONFLICT'
        | 'RATE_LIMITED'
        | 'UPSTREAM_AI_FAILED'
        | 'UPSTREAM_TIMEOUT'
        | 'INTERNAL';
      requestId: string;
    };
    UploadRequest: {
      fileName: string;
      contentType: string;
      /** Format: int64 */
      size: number;
    };
    UploadTicket: {
      docKey: string;
      uploadUrl: string;
      method: string;
      headers: {
        'Content-Type': string;
      };
      /** Format: date-time */
      expiresAt: string;
    };
    InterpretRequest: {
      docKey: string | null;
      request: string;
    };
    Interpretation: {
      /** @enum {string} */
      docType: 'text_pdf' | 'scanned_pdf' | 'excel' | 'bacnet_list' | 'unknown';
      /** Format: int32 */
      pages: number | null;
      /** Format: int32 */
      tableRows: number | null;
      wanted: {
        pointId: string;
        labelKo: string;
        unit: string | null;
      }[];
      recommended: {
        pointId: string;
        labelKo: string;
        unit: string | null;
      }[];
      question: {
        questionId: string;
        text: string;
        options: {
          value: string;
          label: string;
        }[];
      } | null;
      defaults: {
        /** Format: int32 */
        baud: number | null;
        parity: string | null;
        /** Format: int32 */
        slaveId: number | null;
        evidence: {
          /** Format: int32 */
          page: number;
          row: number | null;
          text: string;
        } | null;
      } | null;
      targetBmsHint: string | null;
      /** @description 되물을 질문 전체 (v1.6, question은 그 첫 번째). 질문 ID: q_volt_kind(전압 종류 — volt_avg 평균 상전압 | volt_ll 선간전압), q_target_bms(대상 BMS — bacnet_ip | modbus_tcp | rest), q_energy_dir(전력량 방향 — import 수전 | export 송전 | both) */
      questions?: {
        questionId: string;
        text: string;
        options: {
          value: string;
          label: string;
        }[];
      }[];
      /** @description 서버가 고른 후보 포인트 전체 (v1.6). recommended=true는 wanted · recommended에 든 것 */
      candidatePoints?: {
        pointId: string;
        labelKo: string;
        unit: string | null;
        recommended: boolean;
      }[];
    };
    VoiceRequest: {
      audioKey: string;
    };
    VoiceResult: {
      text: string;
    };
    JobCreate: {
      docKey: string;
      request: string;
      wanted: string[];
      targetBms: string;
      device: {
        name: string;
        site: string;
        floor: string;
        deviceId: string | null;
        /** @description 제조사 (v1.6.1, 선택). 프로파일 · 등록부 · 설비 목록의 vendor로 이어진다. 모르면 null */
        vendor?: string | null;
        /** @description 모델 (v1.6.1, 선택). 프로파일 · 등록부 · 설비 목록의 model로 이어진다. 모르면 null */
        model?: string | null;
      };
      connection: {
        /** @enum {string} */
        transport: 'modbus_tcp' | 'modbus_rtu' | 'bacnet_ip';
        host: string | null;
        /** Format: int32 */
        port: number | null;
        /** Format: int32 */
        slaveId: number | null;
        baud: number | null;
        parity: string | null;
        deviceInstance: number | null;
        /** Format: int32 */
        pollMs: number;
      };
      /** @description A2 질문에 대한 답 (value는 그 질문 options[].value 중 하나) */
      answers: {
        /** @description A2 questions[].questionId 그대로. 질문 ID: q_volt_kind(전압 종류 — volt_avg 평균 상전압 | volt_ll 선간전압), q_target_bms(대상 BMS — bacnet_ip | modbus_tcp | rest), q_energy_dir(전력량 방향 — import 수전 | export 송전 | both) */
        questionId: string;
        value: string;
      }[];
      mode: string;
      source: string;
    };
    Accepted: {
      jobId: string;
      /** @enum {string} */
      status: 'queued';
    };
    JobList: {
      items: {
        jobId: string;
        /** @enum {string} */
        type: 'integration' | 'fault_test' | 'chat' | 'diagnosis';
        /** @enum {string} */
        status:
          | 'queued'
          | 'running'
          | 'repairing'
          | 'review'
          | 'approved'
          | 'done'
          | 'failed'
          | 'needs_human';
        deviceName: string | null;
        progress: {
          /** Format: int32 */
          done: number;
          /** Format: int32 */
          total: number;
        };
        source: string;
        /** Format: date-time */
        updatedAt: string;
        /**
         * Format: date-time
         * @description (v1.6)
         */
        createdAt?: string;
        /**
         * @description 지금 단계 — A5 step과 같음 (v1.6)
         * @enum {string|null}
         */
        stage?:
          | 'inspect'
          | 'parse'
          | 'standardize'
          | 'validate'
          | 'generate'
          | 'twintest'
          | 'repair'
          | 'finish'
          | 'fail'
          | null;
        /** @description (v1.6) */
        tokens?: {
          /** Format: int32 */
          input: number;
          /** Format: int32 */
          output: number;
        };
        /**
         * Format: double
         * @description (v1.6)
         */
        costUsd?: number;
      }[];
      nextCursor: string | null;
    };
    Job: {
      jobId: string;
      /** @enum {string} */
      type: 'integration' | 'fault_test' | 'chat' | 'diagnosis';
      /** @enum {string} */
      status:
        | 'queued'
        | 'running'
        | 'repairing'
        | 'review'
        | 'approved'
        | 'done'
        | 'failed'
        | 'needs_human';
      /**
       * @description 지금 단계 (파이프라인 단계 이름). 대기 중이거나 단계가 없는 작업(chat · diagnosis)은 null. fail = 단계 기록 전에 실패 (v1.8 enum)
       * @enum {string|null}
       */
      step:
        | 'inspect'
        | 'parse'
        | 'standardize'
        | 'validate'
        | 'generate'
        | 'twintest'
        | 'repair'
        | 'finish'
        | 'fail'
        | null;
      progress: {
        /** Format: int32 */
        done: number;
        /** Format: int32 */
        total: number;
      };
      device: {
        name: string;
        site: string;
        floor: string;
        deviceId: string | null;
      } | null;
      doc: {
        docKey: string;
        fileName: string;
        /** @enum {string} */
        docType: 'text_pdf' | 'scanned_pdf' | 'excel' | 'bacnet_list' | 'unknown';
      } | null;
      mode: string;
      fromCache: boolean;
      source: string;
      /** Format: date-time */
      createdAt: string;
      /** Format: date-time */
      updatedAt: string;
      /** Format: double */
      elapsedS: number;
      tokens: {
        /** Format: int32 */
        input: number;
        /** Format: int32 */
        output: number;
      };
      /** Format: double */
      costUsd: number;
      repair: {
        /** Format: int32 */
        attempt: number;
        /** Format: int32 */
        max: number;
        /**
         * @description idle = 수리 전 · repairing = 수리 중 · passed = 수리 뒤 통과 · gave_up = 수리 3번 실패 (v1.8 enum)
         * @enum {string}
         */
        state: 'idle' | 'repairing' | 'passed' | 'gave_up';
      };
      /** Format: int32 */
      reviewLeft: number;
      conflicts: {
        text: string;
        pages: number[];
      }[];
      logs: {
        /** Format: date-time */
        ts: string;
        step: string | null;
        level: string;
        message: string;
      }[];
      points: {
        pointId: string;
        labelKo: string;
        kind: string;
        unit: string | null;
        source: {
          /** Format: int32 */
          fc: number;
          /** Format: int32 */
          register: number | null;
          /** Format: int32 */
          address: number;
          /** Format: int32 */
          count: number;
          type: string;
          wordOrder: string | null;
        };
        transform: {
          expr: string;
          inputs: {
            giga: {
              /** Format: int32 */
              fc: number;
              /** Format: int32 */
              address: number;
              type: string;
            };
          };
        };
        bacnet: {
          objectType: string;
          /** Format: int32 */
          instance: number;
          units: string;
        } | null;
        confidence: string;
        reviewStatus: string;
        evidence: {
          /** Format: int32 */
          page: number;
          /** Format: int32 */
          row: number | null;
          text: string;
        };
      }[];
      /** @description 작업 결과 — type별 모양: integration · fault_test = TwinTestResult, chat · diagnosis = ChatResult. 결과가 아직 없으면 null. 결과 안에 종류 칸이 없어 type으로 가른다 (v1.8) */
      result:
        | (
            | ({
                /** @description 한 줄 요약 (예: 9항목 통과) */
                summary: string;
                /** Format: int32 */
                passed: number;
                /** Format: int32 */
                total: number;
                failed: {
                  scenario: string;
                  /** @description 포인트 ID (오류 응답 확인 실패는 probe) */
                  pointId: string;
                  /**
                   * @description range = 범위 밖 · truth = 실제 값과 다름 · comm = 읽기 오류
                   * @enum {string}
                   */
                  kind: 'range' | 'truth' | 'comm';
                  /** Format: double */
                  read: number | null;
                }[];
              } | null)
            | ({
                answer: string;
                evidence: {
                  /** Format: int32 */
                  page: number;
                  row: number | null;
                  text: string;
                }[];
                /**
                 * @description repair = 작업 대화 · ops = 설비 대화 · 진단
                 * @enum {string}
                 */
                agent: 'repair' | 'ops';
                /** @description 운영 Agent가 만든 제어 제안 ID (없으면 null) */
                createdRequestId: string | null;
              } | null)
          )
        | null;
      /** @description 실패 정보 (status=failed일 때). 파이프라인 실패는 code · message, 작업 시작 실패는 Problem 칸(code · title · detail). 칸은 모두 선택 */
      error: {
        /** @description 오류 코드 (Problem code 또는 단계 오류 이름) */
        code?: string;
        /** @description 파이프라인 단계 오류 설명 */
        message?: string;
        /** @description 작업 시작 실패의 Problem title */
        title?: string;
        /** @description 작업 시작 실패의 Problem detail */
        detail?: string;
      } | null;
      executionId: string | null;
      /** @description B3 승인 때 받은 현장 확인 체크리스트 (v1.6). 승인 전이면 null */
      siteChecks?:
        | {
            id: string;
            label: string;
            checked: boolean;
          }[]
        | null;
    };
    Trace: {
      jobId: string;
      attempts: {
        /** Format: int32 */
        attempt: number;
        failure: string;
        spans: {
          /** Format: int32 */
          seq: number;
          tool: string;
          /** @enum {string} */
          kind: 'ai' | 'tool' | 'test';
          /** Format: int32 */
          startMs: number;
          /** Format: int32 */
          durMs: number;
          /** Format: int32 */
          tokens: number;
          summary: string;
          /** @enum {string|null} */
          result: 'pass' | 'fail' | null;
        }[];
        evidence: {
          /** Format: int32 */
          page: number;
          row: number | null;
          text: string;
        } | null;
        patch: {
          path: string;
          before: string;
          after: string;
        } | null;
        retest: {
          /** Format: int32 */
          passed: number;
          /** Format: int32 */
          total: number;
        } | null;
      }[];
      traceUrl: string | null;
    };
    Evidence: {
      pointId: string;
      /** Format: int32 */
      page: number;
      /** Format: int32 */
      row: number | null;
      text: string;
      /** @description 근거 쪽 그림 주소 (PDF). Excel처럼 쪽 그림이 없는 문서는 null (v1.7.1) — 그때는 sheet · row로 근거 셀 위치를 보여 준다 */
      pageImageUrl: string | null;
      /** @description 근거 시트 이름 (v1.7.1, Excel 문서만 — page는 시트 번호, row는 Excel 줄 번호). PDF는 null */
      sheet?: string | null;
      aiRead: string;
      codeRead: string;
      textractRead: string | null;
    };
    ReviewRequest: {
      pointId: string;
      /** @enum {string} */
      decision: 'ok' | 'edit';
      /** @description ReviewChanges — decision=edit일 때 사람이 고친 변환 설정. 칸이 null이면 그 칸은 그대로 둔다. decision=ok면 null */
      changes: {
        /** @description 단위 (Point.unit) */
        unit?: string | null;
        /** @description 배율 — 변환식(transform.expr) 끝의 배율을 이 값으로 바꾼다. 1이면 배율을 뺀다 */
        scale?: number | null;
        /** @description 두 칸 순서 (source.wordOrder) — ABCD · CDAB · BADC · DCBA */
        wordOrder?: string | null;
        /** @description 되묻기 선택지 값 (프로파일 칸이 아니라 검토 기록에만 남는다) */
        choice?: string | null;
      } | null;
      note: string | null;
    };
    ReviewResult: {
      /** Format: int32 */
      reviewLeft: number;
    };
    ApproveRequest: {
      /** @description 현장 확인 체크리스트 (v1.6). 작업에 저장되어 A5 siteChecks로 보인다 */
      siteChecks?:
        | {
            id: string;
            label: string;
            checked: boolean;
          }[]
        | null;
    };
    ApproveResult: {
      deviceId: string;
      profileId: string;
      /** Format: int32 */
      profileVersion: number;
    };
    ArtifactList: {
      items: {
        /** @enum {string} */
        kind: 'profile_json' | 'points_csv' | 'bacnet_csv' | 'integration_spec_pdf';
        fileName: string;
        url: string;
      }[];
    };
    DeviceList: {
      items: {
        deviceId: string;
        name: string;
        site: string;
        floor: string;
        vendor: string;
        model: string;
        /** @enum {string} */
        transport: 'modbus_tcp' | 'modbus_rtu' | 'bacnet_ip';
        profileId: string;
        /** Format: int32 */
        profileVersion: number;
        /** @enum {string} */
        status: 'online' | 'delayed' | 'alarm' | 'offline';
        /** Format: date-time */
        lastSeen: string | null;
        latest: {
          /** Format: double */
          volt: number;
          /** Format: date-time */
          ts: string;
        } | null;
        fromCache: boolean;
        /** @description 평면도 위 위치 (x · y는 평면도 너비 · 높이에 대한 0~1 비율). 저장 전이면 null (v1.6) */
        location?: {
          floor: string;
          /** Format: double */
          x: number;
          /** Format: double */
          y: number;
        } | null;
        /** @description 마지막 경보 확인 (E7). 확인한 적 없으면 null (v1.6) */
        alarmAck?: {
          by: string;
          /** Format: date-time */
          at: string;
          note: string | null;
        } | null;
      }[];
    };
    DeviceCreate: {
      profileId: string;
      /** Format: int32 */
      version: number;
      name: string;
      site: string;
      floor: string;
      connection: {
        /** @enum {string} */
        transport: 'modbus_tcp' | 'modbus_rtu' | 'bacnet_ip';
        host: string | null;
        /** Format: int32 */
        port: number | null;
        /** Format: int32 */
        slaveId: number | null;
        baud: number | null;
        parity: string | null;
        deviceInstance: number | null;
        /** Format: int32 */
        pollMs: number;
      };
    };
    DeviceCreated: {
      deviceId: string;
      quickTest: {
        /** Format: int32 */
        passed: number;
        /** Format: int32 */
        total: number;
      };
    };
    Reading: {
      deviceId: string;
      /** Format: date-time */
      ts: string;
      /** Format: double */
      volt: number;
      /** Format: double */
      curr: number;
      /** Format: double */
      powerKw: number;
      /** Format: double */
      energyKwh: number;
      /** Format: double */
      pf: number | null;
      /** Format: double */
      freqHz: number | null;
      alarms: {
        pf: boolean;
        freq: boolean;
        thd: boolean;
      };
      /**
       * @description 게이트웨이 판정 — out_of_range = 읽은 값이 포인트 범위 밖 (설비 연결 상태는 C1 status)
       * @enum {string}
       */
      status: 'ok' | 'out_of_range';
    };
    History: {
      deviceId: string;
      /** @enum {string} */
      point: 'volt' | 'curr' | 'power_kw' | 'energy_kwh' | 'pf';
      unit: string;
      /** @enum {string} */
      range: '30s' | '30m' | '24h';
      series: number[][];
    };
    /** @description 칸이 없으면 null과 같다. volt null = 지금 목표 전압 유지. alarmBits null = 지금 경보 비트 유지. reset=true면 기준 전압(reported.baseVolt) · 경보 비트 0으로 되돌린다 (volt · alarmBits는 무시, rampMs는 씀). (v1.6: alarmBits · rampMs · reset, v1.7: comm) */
    TwinUpdate: {
      /** Format: double */
      volt?: number | null;
      /**
       * Format: int32
       * @description 30527번 상태 칸 전체 값(16비트). 3 = 역률(pf) · 4 = 주파수(freq) · 6 = 고조파(thd) 비트는 alarms와 같은 뜻
       */
      alarmBits?: number | null;
      /**
       * Format: int32
       * @description 지금 전압에서 목표 전압까지 서서히 바꾸는 시간(ms). 0 · null이면 바로
       */
      rampMs?: number | null;
      /** @description true면 원래 값으로 되돌림 */
      reset?: boolean | null;
      /**
       * @description 가상 미터 통신 상태 (v1.7). normal = 정상, no_response = Modbus 요청에 답하지 않음(게이트웨이 읽기 시간 초과 → 값이 오지 않음), no_data = 답은 하지만 측정 칸을 모두 0으로 보냄. 없으면 지금 통신 상태 유지, reset=true면 normal
       * @enum {string}
       */
      comm?: 'normal' | 'no_response' | 'no_data';
    };
    /** @description C4 · C7 응답. desired = 목표(Spring이 씀), reported = 가상 미터가 지금 내는 값 */
    TwinState: {
      desired: {
        /** Format: double */
        volt: number;
        alarms: {
          pf: boolean;
          freq: boolean;
          thd: boolean;
        };
        /**
         * Format: int32
         * @description 30527번 상태 칸 전체 값 (v1.6, 모르면 null)
         */
        alarmBits?: number | null;
        /**
         * Format: int32
         * @description 목표 전압까지 걸리는 시간(ms) (v1.6)
         */
        rampMs?: number | null;
        /**
         * @description 가상 미터 통신 상태 (v1.7). normal = 정상, no_response = Modbus 요청에 답하지 않음(게이트웨이 읽기 시간 초과 → 값이 오지 않음), no_data = 답은 하지만 측정 칸을 모두 0으로 보냄
         * @enum {string}
         */
        comm?: 'normal' | 'no_response' | 'no_data';
      };
      reported: {
        /** Format: double */
        volt: number;
        alarms: {
          pf: boolean;
          freq: boolean;
          thd: boolean;
        };
        /**
         * Format: int32
         * @description 30527번 상태 칸 전체 값 (v1.6, 모르면 null)
         */
        alarmBits?: number | null;
        /**
         * Format: double
         * @description 원래(기준) 전압 — reset이 돌아가는 값 (v1.6)
         */
        baseVolt?: number | null;
        /**
         * Format: date-time
         * @description 가상 미터가 지금 desired를 반영한 시각 (v1.6)
         */
        appliedAt?: string | null;
        /** @description 가상 미터가 지금 쓰는 통신 상태 (v1.7, normal · no_response · no_data, 모르면 null) */
        comm?: string | null;
      } | null;
    };
    FaultRequest: {
      /** @enum {string} */
      type: 'word_swap' | 'address_shift' | 'scale' | 'giga_missing' | 'type_mismatch';
    };
    TestSummary: {
      scope: string;
      measured: boolean;
      accuracy: {
        value: number | null;
        /** Format: int32 */
        rows: number;
        /** Format: int32 */
        cells: number;
      };
      confidentErrors: unknown[] | null;
      detection: {
        /** Format: int32 */
        caught: number;
        /** Format: int32 */
        total: number;
        matrix: unknown[];
      };
      tests: {
        /** Format: int32 */
        passed: number;
        /** Format: int32 */
        total: number;
      };
      onoff: unknown[];
      scenarios: unknown[];
      models: unknown[];
      heatmap: {
        rows: unknown[];
        cols: string[];
        wrong: unknown[];
      };
      series: unknown[] | null;
      /** @description 작업별 가상 미터 시험 결과 (v1.6, 최근 순, 최대 50). scope가 jobId면 그 작업 것만 */
      reports?: {
        jobId: string;
        deviceName: string | null;
        /** @enum {string} */
        result: 'pass' | 'fail';
        /** Format: date-time */
        checkedAt: string;
        /** @description 근거 주소 (없으면 null) */
        evidenceUrl?: string | null;
      }[];
    };
    Regression: {
      runs: {
        /** Format: date-time */
        ts: string;
        /** Format: double */
        passRate: number;
        failed: unknown[];
      }[];
      evalScores: {
        /** Format: date-time */
        ts: string;
        /** Format: double */
        score: number;
      }[];
    };
    ChatRequest: {
      prompt: string;
      jobId: string | null;
      deviceId: string | null;
      screen: string;
    };
    Diagnosis: {
      deviceId: string;
      /** Format: date-time */
      createdAt: string;
      alarms: {
        pf: boolean;
        freq: boolean;
        thd: boolean;
      };
      finding: string;
      chartUrl: string | null;
      evidence: {
        /** Format: int32 */
        page: number;
        row: number | null;
        text: string;
      }[];
      suggestedRequestId: string | null;
      /** @description 가능한 원인 (한국어 문장, 가능성 높은 순) (v1.6) */
      causes?: string[];
      /** @description 권고 (v1.6). controlRequestId는 이 권고를 위해 만든 제어 제안(E3 requestId), 없으면 null */
      recommendations?: {
        action: string;
        reason: string;
        controlRequestId: string | null;
      }[];
    };
    ControlList: {
      items: {
        requestId: string;
        deviceId: string;
        command: {
          name: string;
          /** Format: int32 */
          register: number;
          /** Format: int32 */
          address: number;
          /** Format: int32 */
          fc: number;
          /** Format: int32 */
          value: number;
        };
        reason: string;
        evidence: {
          /** Format: int32 */
          page: number;
          /** Format: int32 */
          row: number | null;
          text: string;
        };
        impact: string;
        /** @enum {string} */
        risk: 'low' | 'medium' | 'high';
        /** @enum {string} */
        status: 'pending' | 'approved' | 'executing' | 'done' | 'failed' | 'rejected';
        proposedBy: string;
        decidedBy: string | null;
        readback: Record<string, never> | null;
        /** Format: date-time */
        createdAt: string;
        /** Format: date-time */
        updatedAt: string;
        audit: {
          /** Format: date-time */
          ts: string;
          actor: string;
          /** @enum {string} */
          action:
            | 'proposed'
            | 'blocked'
            | 'approved'
            | 'rejected'
            | 'executing'
            | 'denied_without_approval'
            | 'written'
            | 'readback_ok'
            | 'readback_mismatch'
            | 'failed';
          detail: string | null;
        }[];
        /**
         * Format: date-time
         * @description pending 제안의 승인 권장 마감 — 화면 표시용 (createdAt + 30분, 서버가 막지는 않음). 끝난 요청은 null (v1.6)
         */
        expiresAt?: string | null;
        /** @description 설비 이름 (v1.6) */
        deviceName?: string | null;
        /** @description 설비 층 (v1.6) */
        floor?: string | null;
        /**
         * Format: int32
         * @description 요청 항목 판 — 상태가 바뀔 때마다 1씩 오름 (v1.6)
         */
        version?: number | null;
      }[];
      blocked: {
        command: string;
        reason: string;
        /** Format: date-time */
        requestedAt: string;
      }[];
    };
    Decision: {
      /** @enum {string} */
      decision: 'approve' | 'reject' | 'execute';
      /** @description 결정 메모 (v1.6) — E3 audit[].detail에 남는다 */
      note?: string | null;
    };
    DecisionResult: {
      accepted: boolean;
      /** @enum {string} */
      status: 'executing' | 'rejected';
    };
    NotificationList: {
      items: {
        notificationId: string;
        /** Format: date-time */
        ts: string;
        /**
         * @description alarm = 경보 · approval = 제어 제안(승인 대기) · job_done · job_failed = 작업 끝 · control_approved · control_rejected = 제어 제안 승인 · 거절 (v1.7)
         * @enum {string}
         */
        type:
          | 'alarm'
          | 'approval'
          | 'job_done'
          | 'job_failed'
          | 'control_approved'
          | 'control_rejected';
        deviceId: string | null;
        jobId: string | null;
        title: string;
        body: string;
        linkScreen: string;
      }[];
    };
    ProfileList: {
      items: {
        profileId: string;
        vendor: string;
        model: string;
        docVersion: string;
        /** Format: int32 */
        latestVersion: number;
        /** Format: int32 */
        devicesCount: number;
        lastRegression: {
          /** Format: date-time */
          ts: string;
          /** Format: double */
          passRate: number;
        } | null;
      }[];
    };
    ProfileDetail: {
      profileId: string;
      vendor: string;
      model: string;
      docVersion: string;
      versions: {
        /** Format: int32 */
        version: number;
        /** Format: date-time */
        createdAt: string;
        createdBy: string;
        reason: string;
        /** Format: int32 */
        pointsCount: number;
      }[];
      memory: {
        key: string;
        value: string;
      }[];
      /**
       * Format: int32
       * @description ?version=으로 고른 판 (없으면 null) (v1.6)
       */
      selectedVersion?: number | null;
      /** @description ?version=의 포인트 목록 (v1.6). version을 주지 않으면 null */
      points?:
        | {
            pointId: string;
            labelKo: string;
            unit: string | null;
            access: string;
            source: {
              /** Format: int32 */
              fc: number;
              /** Format: int32 */
              register: number | null;
              /** Format: int32 */
              address: number;
              /** Format: int32 */
              count: number;
              type: string;
            };
            evidence: {
              /** Format: int32 */
              page: number;
              /** Format: int32 */
              row: number | null;
              text: string;
            };
          }[]
        | null;
    };
    IdentifyRequest: {
      connection: {
        /** @enum {string} */
        transport: 'modbus_tcp' | 'modbus_rtu' | 'bacnet_ip';
        host: string | null;
        /** Format: int32 */
        port: number | null;
        /** Format: int32 */
        slaveId: number | null;
        baud: number | null;
        parity: string | null;
        deviceInstance: number | null;
        /** Format: int32 */
        pollMs: number;
      };
    };
    IdentifyResult: {
      vendor: string | null;
      model: string | null;
      version: string | null;
      method: string;
      candidates: {
        profileId: string;
        /** Format: int32 */
        version: number;
        /** Format: double */
        score: number;
      }[];
    };
    Me: {
      userId: string;
      email: string;
      name: string;
      pictureUrl: string | null;
      /**
       * @description admin = 관리자 이메일 목록, member = 로그인 허용 이메일 · 도메인. 관리자 전용 API: B3 · E4 · F4
       * @enum {string}
       */
      role: 'admin' | 'member';
      /** Format: date-time */
      createdAt: string;
    };
    /** @description C6 요청 — 평면도 위 위치 (v1.6) */
    LocationUpdate: {
      floor: string;
      /** Format: double */
      x: number;
      /** Format: double */
      y: number;
    };
    /** @description C6 응답 (v1.6) */
    DeviceLocation: {
      deviceId: string;
      location: {
        floor: string;
        /** Format: double */
        x: number;
        /** Format: double */
        y: number;
      };
    };
    /** @description E7 요청 — 메모만 선택 (v1.6) */
    AlarmAckRequest: {
      note?: string | null;
    };
    /** @description E7 응답 (v1.6) */
    AlarmAckResult: {
      deviceId: string;
      alarmAck: {
        by: string;
        /** Format: date-time */
        at: string;
        note: string | null;
      };
    };
    /** @description E6 요청 (v1.6) */
    DiagnosisRequest: {
      /** @description 운영 Agent에게 덧붙일 말 (없으면 기본 진단 요청) */
      prompt?: string | null;
    };
  };
  responses: never;
  parameters: never;
  requestBodies: never;
  headers: never;
  pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
  A1: {
    parameters: {
      query?: never;
      header: {
        'X-Request-Id'?: string;
        'X-XSRF-TOKEN': string;
      };
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        /**
         * @example {
         *       "fileName": "[GIMAC1000] Modbus Map_KO_V4.4.pdf",
         *       "contentType": "application/pdf",
         *       "size": 1843200
         *     }
         */
        'application/json': components['schemas']['UploadRequest'];
      };
    };
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "docKey": "doc_01JD3Q8Z5K6V2M4N7P9R1T3W5X",
           *       "uploadUrl": "https://autobridge-dev.s3.ap-northeast-2.amazonaws.com/uploads/doc_01JD3Q8Z5K6V2M4N7P9R1T3W5X/source.pdf?X-Amz-...",
           *       "method": "PUT",
           *       "headers": {
           *         "Content-Type": "application/pdf"
           *       },
           *       "expiresAt": "2026-11-21T05:10:00Z"
           *     }
           */
          'application/json': components['schemas']['UploadTicket'];
        };
      };
      /** @description VALIDATION_FAILED */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  A2: {
    parameters: {
      query?: never;
      header: {
        'X-Request-Id'?: string;
        'X-XSRF-TOKEN': string;
      };
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        /**
         * @example {
         *       "docKey": "doc_01JD3Q8Z5K6V2M4N7P9R1T3W5X",
         *       "request": "3층 분전반 전력미터의 전압, 전류, 순시 전력, 누적 전력량을 BMS에 연결해 줘."
         *     }
         */
        'application/json': components['schemas']['InterpretRequest'];
      };
    };
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "docType": "text_pdf",
           *       "pages": 21,
           *       "tableRows": 332,
           *       "wanted": [
           *         {
           *           "pointId": "volt_avg",
           *           "labelKo": "평균 전압",
           *           "unit": "V"
           *         },
           *         {
           *           "pointId": "curr_avg",
           *           "labelKo": "평균 전류",
           *           "unit": "A"
           *         },
           *         {
           *           "pointId": "power_active_total",
           *           "labelKo": "순시 유효전력",
           *           "unit": "kW"
           *         },
           *         {
           *           "pointId": "energy_active_import",
           *           "labelKo": "누적 전력량",
           *           "unit": "kWh"
           *         }
           *       ],
           *       "recommended": [
           *         {
           *           "pointId": "pf_total",
           *           "labelKo": "역률",
           *           "unit": null
           *         },
           *         {
           *           "pointId": "freq",
           *           "labelKo": "주파수",
           *           "unit": "Hz"
           *         }
           *       ],
           *       "question": {
           *         "questionId": "q_volt_kind",
           *         "text": "\"전압\"은 평균 상전압(30001)인가요, 선간전압(30017~)인가요?",
           *         "options": [
           *           {
           *             "value": "volt_avg",
           *             "label": "평균 상전압"
           *           },
           *           {
           *             "value": "volt_ll",
           *             "label": "선간전압 3개"
           *           }
           *         ]
           *       },
           *       "defaults": {
           *         "baud": 38400,
           *         "parity": "none",
           *         "slaveId": 1,
           *         "evidence": {
           *           "page": 1,
           *           "row": null,
           *           "text": "통신 기본값"
           *         }
           *       },
           *       "targetBmsHint": null,
           *       "questions": [
           *         {
           *           "questionId": "q_volt_kind",
           *           "text": "\"전압\"은 평균 상전압(30001)인가요, 선간전압(30017~)인가요?",
           *           "options": [
           *             {
           *               "value": "volt_avg",
           *               "label": "평균 상전압"
           *             },
           *             {
           *               "value": "volt_ll",
           *               "label": "선간전압 3개"
           *             }
           *           ]
           *         },
           *         {
           *           "questionId": "q_target_bms",
           *           "text": "어느 BMS에 연결하나요?",
           *           "options": [
           *             {
           *               "value": "bacnet_ip",
           *               "label": "BACnet/IP"
           *             },
           *             {
           *               "value": "modbus_tcp",
           *               "label": "Modbus TCP"
           *             },
           *             {
           *               "value": "rest",
           *               "label": "REST"
           *             }
           *           ]
           *         }
           *       ],
           *       "candidatePoints": [
           *         {
           *           "pointId": "volt_avg",
           *           "labelKo": "평균 전압",
           *           "unit": "V",
           *           "recommended": true
           *         },
           *         {
           *           "pointId": "curr_avg",
           *           "labelKo": "평균 전류",
           *           "unit": "A",
           *           "recommended": true
           *         },
           *         {
           *           "pointId": "power_active_total",
           *           "labelKo": "순시 유효전력",
           *           "unit": "kW",
           *           "recommended": true
           *         },
           *         {
           *           "pointId": "energy_active_import",
           *           "labelKo": "누적 전력량",
           *           "unit": "kWh",
           *           "recommended": true
           *         },
           *         {
           *           "pointId": "pf_total",
           *           "labelKo": "역률",
           *           "unit": null,
           *           "recommended": true
           *         },
           *         {
           *           "pointId": "freq",
           *           "labelKo": "주파수",
           *           "unit": "Hz",
           *           "recommended": true
           *         },
           *         {
           *           "pointId": "volt_ab",
           *           "labelKo": "AB상 선간전압",
           *           "unit": "V",
           *           "recommended": false
           *         }
           *       ]
           *     }
           */
          'application/json': components['schemas']['Interpretation'];
        };
      };
      /** @description VALIDATION_FAILED */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description UPSTREAM_AI_FAILED */
      502: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description UPSTREAM_TIMEOUT */
      504: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  A3: {
    parameters: {
      query?: never;
      header: {
        'X-Request-Id'?: string;
        'X-XSRF-TOKEN': string;
      };
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        /**
         * @example {
         *       "audioKey": "doc_01JD3Q9A1B2C3D4E5F6G7H8J9K"
         *     }
         */
        'application/json': components['schemas']['VoiceRequest'];
      };
    };
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "text": "3층 분전반 미터 전압이랑 전류 연결해 줘"
           *     }
           */
          'application/json': components['schemas']['VoiceResult'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description UPSTREAM_TIMEOUT */
      504: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  A7: {
    parameters: {
      query?: {
        status?: string;
        type?: 'integration' | 'fault_test' | 'chat' | 'diagnosis';
        limit?: number;
        cursor?: string;
      };
      header?: {
        'X-Request-Id'?: string;
      };
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "items": [
           *         {
           *           "jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K",
           *           "type": "integration",
           *           "status": "review",
           *           "deviceName": "PM-01",
           *           "progress": {
           *             "done": 6,
           *             "total": 6
           *           },
           *           "source": "web",
           *           "updatedAt": "2026-11-21T05:01:30Z",
           *           "createdAt": "2026-11-21T05:00:00Z",
           *           "stage": "finish",
           *           "tokens": {
           *             "input": 41200,
           *             "output": 18000
           *           },
           *           "costUsd": 0.2104
           *         }
           *       ],
           *       "nextCursor": null
           *     }
           */
          'application/json': components['schemas']['JobList'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  A4: {
    parameters: {
      query?: never;
      header: {
        'Idempotency-Key': string;
        'X-Request-Id'?: string;
        'X-XSRF-TOKEN': string;
      };
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        /**
         * @example {
         *       "docKey": "doc_01JD3Q8Z5K6V2M4N7P9R1T3W5X",
         *       "request": "전압, 전류, 순시 전력, 누적 전력량 연결해 줘",
         *       "wanted": [
         *         "volt_avg",
         *         "curr_avg",
         *         "power_active_total",
         *         "energy_active_import"
         *       ],
         *       "targetBms": "c",
         *       "device": {
         *         "name": "PM-01",
         *         "site": "main",
         *         "floor": "3F",
         *         "deviceId": null
         *       },
         *       "connection": {
         *         "transport": "modbus_tcp",
         *         "host": "10.0.3.21",
         *         "port": 5020,
         *         "slaveId": 1,
         *         "baud": null,
         *         "parity": null,
         *         "deviceInstance": null,
         *         "pollMs": 1000
         *       },
         *       "answers": [
         *         {
         *           "questionId": "q_volt_kind",
         *           "value": "volt_avg"
         *         }
         *       ],
         *       "mode": "fresh",
         *       "source": "web"
         *     }
         */
        'application/json': components['schemas']['JobCreate'];
      };
    };
    responses: {
      /** @description Success */
      202: {
        headers: {
          /** @description Job status URL */
          Location?: string;
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K",
           *       "status": "queued"
           *     }
           */
          'application/json': components['schemas']['Accepted'];
        };
      };
      /** @description VALIDATION_FAILED */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  A5: {
    parameters: {
      query?: {
        include?: string;
      };
      header?: {
        'X-Request-Id'?: string;
      };
      path: {
        jobId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K",
           *       "type": "integration",
           *       "status": "repairing",
           *       "step": "repair",
           *       "progress": {
           *         "done": 6,
           *         "total": 6
           *       },
           *       "device": {
           *         "name": "PM-01",
           *         "site": "main",
           *         "floor": "3F",
           *         "deviceId": null
           *       },
           *       "doc": {
           *         "docKey": "doc_01JD3Q8Z5K6V2M4N7P9R1T3W5X",
           *         "fileName": "[GIMAC1000] Modbus Map_KO_V4.4.pdf",
           *         "docType": "text_pdf"
           *       },
           *       "mode": "fresh",
           *       "fromCache": false,
           *       "source": "web",
           *       "createdAt": "2026-11-21T05:00:00Z",
           *       "updatedAt": "2026-11-21T05:01:14Z",
           *       "elapsedS": 74.2,
           *       "tokens": {
           *         "input": 41200,
           *         "output": 18000
           *       },
           *       "costUsd": 0.2104,
           *       "repair": {
           *         "attempt": 1,
           *         "max": 3,
           *         "state": "repairing"
           *       },
           *       "reviewLeft": 3,
           *       "conflicts": [
           *         {
           *           "text": "통신 속도 19600 vs 19200",
           *           "pages": [
           *             7,
           *             12
           *           ]
           *         }
           *       ],
           *       "logs": [
           *         {
           *           "ts": "2026-11-21T05:01:14Z",
           *           "step": "twin_test",
           *           "level": "warn",
           *           "message": "가상 시험 실패 — 범위 검사 4건"
           *         }
           *       ],
           *       "points": [
           *         {
           *           "pointId": "energy_active_import",
           *           "labelKo": "누적 전력량",
           *           "kind": "requested",
           *           "unit": "kWh",
           *           "source": {
           *             "fc": 4,
           *             "register": 30033,
           *             "address": 32,
           *             "count": 2,
           *             "type": "float32",
           *             "wordOrder": "ABCD"
           *           },
           *           "transform": {
           *             "expr": "(raw + giga * 1e9) * 0.001",
           *             "inputs": {
           *               "giga": {
           *                 "fc": 4,
           *                 "address": 530,
           *                 "type": "uint16"
           *               }
           *             }
           *           },
           *           "bacnet": {
           *             "objectType": "analog-input",
           *             "instance": 4,
           *             "units": "kilowatt-hours"
           *           },
           *           "confidence": "review",
           *           "reviewStatus": "pending",
           *           "evidence": {
           *             "page": 1,
           *             "row": 36,
           *             "text": "30033 32 4 순방향유효전력량 … Wh F004 R O 전력량 Read 시 Giga 카운터 값(30531)을 합산 필요"
           *           }
           *         }
           *       ],
           *       "result": null,
           *       "error": null,
           *       "executionId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K",
           *       "siteChecks": null
           *     }
           */
          'application/json': components['schemas']['Job'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  A6: {
    parameters: {
      query?: never;
      header?: {
        'X-Request-Id'?: string;
      };
      path: {
        jobId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K",
           *       "attempts": [
           *         {
           *           "attempt": 1,
           *           "failure": "범위 검사 실패 4건: 모든 float32 값이 허용 범위 밖",
           *           "spans": [
           *             {
           *               "seq": 1,
           *               "tool": "run_twin_test",
           *               "kind": "test",
           *               "startMs": 0,
           *               "durMs": 3100,
           *               "tokens": 0,
           *               "summary": "24항목 중 4 실패",
           *               "result": "fail"
           *             },
           *             {
           *               "seq": 2,
           *               "tool": "read_manual_page",
           *               "kind": "ai",
           *               "startMs": 7300,
           *               "durMs": 2600,
           *               "tokens": 5200,
           *               "summary": "6~7쪽 SWAP 설정",
           *               "result": null
           *             },
           *             {
           *               "seq": 3,
           *               "tool": "patch_profile",
           *               "kind": "tool",
           *               "startMs": 9900,
           *               "durMs": 400,
           *               "tokens": 0,
           *               "summary": "word_order 변경",
           *               "result": null
           *             },
           *             {
           *               "seq": 4,
           *               "tool": "run_twin_test",
           *               "kind": "test",
           *               "startMs": 10800,
           *               "durMs": 3000,
           *               "tokens": 0,
           *               "summary": "24항목 통과",
           *               "result": "pass"
           *             }
           *           ],
           *           "evidence": {
           *             "page": 7,
           *             "row": null,
           *             "text": "41022 Ethernet SWAP 설정 (기본 On)"
           *           },
           *           "patch": {
           *             "path": "points[*].source.word_order",
           *             "before": "ABCD",
           *             "after": "CDAB"
           *           },
           *           "retest": {
           *             "passed": 24,
           *             "total": 24
           *           }
           *         }
           *       ],
           *       "traceUrl": null
           *     }
           */
          'application/json': components['schemas']['Trace'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  B1: {
    parameters: {
      query?: never;
      header?: {
        'X-Request-Id'?: string;
      };
      path: {
        jobId: string;
        pointId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "pointId": "energy_active_import",
           *       "page": 1,
           *       "row": 36,
           *       "text": "30033 32 4 순방향유효전력량 … Wh F004 R O 전력량 Read 시 Giga 카운터 값(30531)을 합산 필요",
           *       "pageImageUrl": "https://autobridge-dev.s3.ap-northeast-2.amazonaws.com/pages/doc_01JD3Q8Z5K6V2M4N7P9R1T3W5X/p1.png?X-Amz-...",
           *       "aiRead": "30033 + 30531 (Giga)",
           *       "codeRead": "30033 · 비고 열",
           *       "textractRead": null
           *     }
           */
          'application/json': components['schemas']['Evidence'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  B2: {
    parameters: {
      query?: never;
      header: {
        'X-Request-Id'?: string;
        'X-XSRF-TOKEN': string;
      };
      path: {
        jobId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        /**
         * @example {
         *       "pointId": "energy_active_import",
         *       "decision": "ok",
         *       "changes": null,
         *       "note": "Giga 곱셈값은 현장 확인"
         *     }
         */
        'application/json': components['schemas']['ReviewRequest'];
      };
    };
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "reviewLeft": 2
           *     }
           */
          'application/json': components['schemas']['ReviewResult'];
        };
      };
      /** @description VALIDATION_FAILED */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description CONFLICT */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  B3: {
    parameters: {
      query?: never;
      header: {
        'Idempotency-Key': string;
        'X-Request-Id'?: string;
        'X-XSRF-TOKEN': string;
      };
      path: {
        jobId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        /**
         * @example {
         *       "siteChecks": [
         *         {
         *           "id": "swap",
         *           "label": "두 칸 순서(SWAP) 실제 설정",
         *           "checked": true
         *         },
         *         {
         *           "id": "giga",
         *           "label": "Giga 카운터 곱셈값",
         *           "checked": true
         *         },
         *         {
         *           "id": "ct_pt",
         *           "label": "CT·PT 비율 반영 여부",
         *           "checked": false
         *         }
         *       ]
         *     }
         */
        'application/json': components['schemas']['ApproveRequest'];
      };
    };
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K",
           *       "profileId": "prof_lselectric_gimac1000",
           *       "profileVersion": 1
           *     }
           */
          'application/json': components['schemas']['ApproveResult'];
        };
      };
      /** @description FORBIDDEN */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description REVIEW_NOT_DONE */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description UPSTREAM_AI_FAILED */
      502: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  B4: {
    parameters: {
      query?: never;
      header?: {
        'X-Request-Id'?: string;
      };
      path: {
        jobId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "items": [
           *         {
           *           "kind": "profile_json",
           *           "fileName": "profile.json",
           *           "url": "https://…/profile.json?X-Amz-…"
           *         },
           *         {
           *           "kind": "points_csv",
           *           "fileName": "points.csv",
           *           "url": "https://…/points.csv?X-Amz-…"
           *         },
           *         {
           *           "kind": "bacnet_csv",
           *           "fileName": "bacnet_objects.csv",
           *           "url": "https://…/bacnet_objects.csv?X-Amz-…"
           *         },
           *         {
           *           "kind": "integration_spec_pdf",
           *           "fileName": "연동설정서_PM-01.pdf",
           *           "url": "https://…/integration_spec.pdf?X-Amz-…"
           *         }
           *       ]
           *     }
           */
          'application/json': components['schemas']['ArtifactList'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description CONFLICT */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  C1: {
    parameters: {
      query?: {
        site?: string;
      };
      header?: {
        'X-Request-Id'?: string;
      };
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "items": [
           *         {
           *           "deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K",
           *           "name": "PM-01",
           *           "site": "main",
           *           "floor": "3F",
           *           "vendor": "LS ELECTRIC",
           *           "model": "GIMAC1000",
           *           "transport": "modbus_tcp",
           *           "profileId": "prof_lselectric_gimac1000",
           *           "profileVersion": 1,
           *           "status": "online",
           *           "lastSeen": "2026-11-21T05:03:01Z",
           *           "latest": {
           *             "volt": 220.9,
           *             "ts": "2026-11-21T05:03:01Z"
           *           },
           *           "fromCache": false,
           *           "location": {
           *             "floor": "3F",
           *             "x": 0.42,
           *             "y": 0.61
           *           },
           *           "alarmAck": {
           *             "by": "usr_01JD3P0A2B3C4D5E6F7G8H9J0K",
           *             "at": "2026-11-21T05:25:00Z",
           *             "note": "현장 확인 중"
           *           }
           *         }
           *       ]
           *     }
           */
          'application/json': components['schemas']['DeviceList'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  F4: {
    parameters: {
      query?: never;
      header: {
        'Idempotency-Key': string;
        'X-Request-Id'?: string;
        'X-XSRF-TOKEN': string;
      };
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        /**
         * @example {
         *       "profileId": "prof_lselectric_gimac1000",
         *       "version": 1,
         *       "name": "PM-02",
         *       "site": "main",
         *       "floor": "2F",
         *       "connection": {
         *         "transport": "modbus_tcp",
         *         "host": "10.0.2.21",
         *         "port": 5020,
         *         "slaveId": 1,
         *         "baud": null,
         *         "parity": null,
         *         "deviceInstance": null,
         *         "pollMs": 1000
         *       }
         *     }
         */
        'application/json': components['schemas']['DeviceCreate'];
      };
    };
    responses: {
      /** @description Success */
      201: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "deviceId": "dev_01JD3X0A2B3C4D5E6F7G8H9J0K",
           *       "quickTest": {
           *         "passed": 24,
           *         "total": 24
           *       }
           *     }
           */
          'application/json': components['schemas']['DeviceCreated'];
        };
      };
      /** @description VALIDATION_FAILED */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description FORBIDDEN */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description CONFLICT */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  C2: {
    parameters: {
      query?: never;
      header?: {
        'X-Request-Id'?: string;
      };
      path: {
        deviceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K",
           *       "ts": "2026-11-21T05:03:01Z",
           *       "volt": 220.9,
           *       "curr": 12.9,
           *       "powerKw": 2.71,
           *       "energyKwh": 1285,
           *       "pf": 0.95,
           *       "freqHz": 60,
           *       "alarms": {
           *         "pf": false,
           *         "freq": false,
           *         "thd": false
           *       },
           *       "status": "ok"
           *     }
           */
          'application/json': components['schemas']['Reading'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  C3: {
    parameters: {
      query: {
        point: 'volt' | 'curr' | 'power_kw' | 'energy_kwh' | 'pf';
        range: '30s' | '30m' | '24h';
      };
      header?: {
        'X-Request-Id'?: string;
      };
      path: {
        deviceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K",
           *       "point": "volt",
           *       "unit": "V",
           *       "range": "30s",
           *       "series": [
           *         [
           *           1763701371000,
           *           220.8
           *         ],
           *         [
           *           1763701372000,
           *           220.9
           *         ],
           *         [
           *           1763701373000,
           *           221
           *         ]
           *       ]
           *     }
           */
          'application/json': components['schemas']['History'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  C7: {
    parameters: {
      query?: never;
      header?: {
        'X-Request-Id'?: string;
      };
      path: {
        deviceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "desired": {
           *         "volt": 230,
           *         "alarms": {
           *           "pf": true,
           *           "freq": false,
           *           "thd": false
           *         },
           *         "alarmBits": 8,
           *         "rampMs": 5000
           *       },
           *       "reported": {
           *         "volt": 224.6,
           *         "alarms": {
           *           "pf": true,
           *           "freq": false,
           *           "thd": false
           *         },
           *         "alarmBits": 8,
           *         "baseVolt": 220.9,
           *         "appliedAt": "2026-11-21T05:10:03Z"
           *       }
           *     }
           */
          'application/json': components['schemas']['TwinState'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description CONFLICT */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  C4: {
    parameters: {
      query?: never;
      header: {
        'X-Request-Id'?: string;
        'X-XSRF-TOKEN': string;
      };
      path: {
        deviceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        /**
         * @example {
         *       "volt": 230,
         *       "alarmBits": 8,
         *       "rampMs": 5000
         *     }
         */
        'application/json': components['schemas']['TwinUpdate'];
      };
    };
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "desired": {
           *         "volt": 230,
           *         "alarms": {
           *           "pf": true,
           *           "freq": false,
           *           "thd": false
           *         },
           *         "alarmBits": 8,
           *         "rampMs": 5000
           *       },
           *       "reported": {
           *         "volt": 224.6,
           *         "alarms": {
           *           "pf": true,
           *           "freq": false,
           *           "thd": false
           *         },
           *         "alarmBits": 8,
           *         "baseVolt": 220.9,
           *         "appliedAt": "2026-11-21T05:10:03Z"
           *       }
           *     }
           */
          'application/json': components['schemas']['TwinState'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description CONFLICT */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  C5: {
    parameters: {
      query?: never;
      header: {
        'Idempotency-Key': string;
        'X-Request-Id'?: string;
        'X-XSRF-TOKEN': string;
      };
      path: {
        deviceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        /**
         * @example {
         *       "type": "word_swap"
         *     }
         */
        'application/json': components['schemas']['FaultRequest'];
      };
    };
    responses: {
      /** @description Success */
      202: {
        headers: {
          /** @description Job status URL */
          Location?: string;
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "jobId": "job_01JD3T0A2B3C4D5E6F7G8H9J0K",
           *       "status": "queued"
           *     }
           */
          'application/json': components['schemas']['Accepted'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  C6: {
    parameters: {
      query?: never;
      header: {
        'X-Request-Id'?: string;
        'X-XSRF-TOKEN': string;
      };
      path: {
        deviceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        /**
         * @example {
         *       "floor": "3F",
         *       "x": 0.42,
         *       "y": 0.61
         *     }
         */
        'application/json': components['schemas']['LocationUpdate'];
      };
    };
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K",
           *       "location": {
           *         "floor": "3F",
           *         "x": 0.42,
           *         "y": 0.61
           *       }
           *     }
           */
          'application/json': components['schemas']['DeviceLocation'];
        };
      };
      /** @description VALIDATION_FAILED */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  D1: {
    parameters: {
      query?: {
        scope?: string;
      };
      header?: {
        'X-Request-Id'?: string;
      };
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "scope": "all",
           *       "measured": false,
           *       "accuracy": {
           *         "value": null,
           *         "rows": 60,
           *         "cells": 420
           *       },
           *       "confidentErrors": null,
           *       "detection": {
           *         "caught": 0,
           *         "total": 5,
           *         "matrix": []
           *       },
           *       "tests": {
           *         "passed": 0,
           *         "total": 24
           *       },
           *       "onoff": [],
           *       "scenarios": [],
           *       "models": [],
           *       "heatmap": {
           *         "rows": [],
           *         "cols": [
           *           "번호",
           *           "명령",
           *           "칸",
           *           "형식",
           *           "배율",
           *           "단위",
           *           "이름"
           *         ],
           *         "wrong": []
           *       },
           *       "series": null,
           *       "reports": [
           *         {
           *           "jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K",
           *           "deviceName": "PM-01",
           *           "result": "pass",
           *           "checkedAt": "2026-11-21T05:01:30Z",
           *           "evidenceUrl": null
           *         }
           *       ]
           *     }
           */
          'application/json': components['schemas']['TestSummary'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  D2: {
    parameters: {
      query?: {
        range?: '24h' | '7d';
      };
      header?: {
        'X-Request-Id'?: string;
      };
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "runs": [
           *         {
           *           "ts": "2026-11-21T06:00:00Z",
           *           "passRate": 1,
           *           "failed": []
           *         }
           *       ],
           *       "evalScores": [
           *         {
           *           "ts": "2026-11-21T06:00:00Z",
           *           "score": 0.9
           *         }
           *       ]
           *     }
           */
          'application/json': components['schemas']['Regression'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  E1: {
    parameters: {
      query?: never;
      header: {
        'Idempotency-Key': string;
        'X-Request-Id'?: string;
        'X-XSRF-TOKEN': string;
      };
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        /**
         * @example {
         *       "prompt": "B상 전류는 왜 빠졌어?",
         *       "jobId": "job_01JD3R0A2B3C4D5E6F7G8H9J0K",
         *       "deviceId": null,
         *       "screen": "review"
         *     }
         */
        'application/json': components['schemas']['ChatRequest'];
      };
    };
    responses: {
      /** @description Success */
      202: {
        headers: {
          /** @description Job status URL */
          Location?: string;
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "jobId": "job_01JD3U0A2B3C4D5E6F7G8H9J0K",
           *       "status": "queued"
           *     }
           */
          'application/json': components['schemas']['Accepted'];
        };
      };
      /** @description VALIDATION_FAILED */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  E2: {
    parameters: {
      query?: never;
      header?: {
        'X-Request-Id'?: string;
      };
      path: {
        deviceId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K",
           *       "createdAt": "2026-11-21T05:20:00Z",
           *       "alarms": {
           *         "pf": true,
           *         "freq": false,
           *         "thd": false
           *       },
           *       "finding": "역률이 30분 동안 0.96에서 0.82로 떨어졌고 장비가 역률 경보(30527번 3번 비트)를 켰습니다.",
           *       "chartUrl": null,
           *       "evidence": [
           *         {
           *           "page": 13,
           *           "row": null,
           *           "text": "Status Flag bit3 역률"
           *         }
           *       ],
           *       "suggestedRequestId": null,
           *       "causes": [
           *         "유도성 부하(전동기 · 조명 안정기)가 늘어 무효전력이 커짐",
           *         "역률 보상 콘덴서가 꺼졌거나 고장"
           *       ],
           *       "recommendations": [
           *         {
           *           "action": "역률 보상 콘덴서 뱅크 동작 확인",
           *           "reason": "역률 경보(30527번 3번 비트)가 켜짐",
           *           "controlRequestId": null
           *         },
           *         {
           *           "action": "월 점검 뒤 최대 수요전력 기록 초기화",
           *           "reason": "기록 초기화는 누적 전력량에 영향 없음",
           *           "controlRequestId": "cr_01JD3V0A2B3C4D5E6F7G8H9J0K"
           *         }
           *       ]
           *     }
           */
          'application/json': components['schemas']['Diagnosis'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  E6: {
    parameters: {
      query?: never;
      header: {
        'Idempotency-Key': string;
        'X-Request-Id'?: string;
        'X-XSRF-TOKEN': string;
      };
      path: {
        deviceId: string;
      };
      cookie?: never;
    };
    requestBody?: {
      content: {
        /**
         * @example {
         *       "prompt": "역률이 떨어진 원인을 봐 줘"
         *     }
         */
        'application/json': components['schemas']['DiagnosisRequest'];
      };
    };
    responses: {
      /** @description Success */
      202: {
        headers: {
          /** @description Job status URL */
          Location?: string;
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "jobId": "job_01JD3W0A2B3C4D5E6F7G8H9J0K",
           *       "status": "queued"
           *     }
           */
          'application/json': components['schemas']['Accepted'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description UPSTREAM_AI_FAILED */
      502: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  E7: {
    parameters: {
      query?: never;
      header: {
        'Idempotency-Key': string;
        'X-Request-Id'?: string;
        'X-XSRF-TOKEN': string;
      };
      path: {
        deviceId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        /**
         * @example {
         *       "note": "현장 확인 중"
         *     }
         */
        'application/json': components['schemas']['AlarmAckRequest'];
      };
    };
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K",
           *       "alarmAck": {
           *         "by": "usr_01JD3P0A2B3C4D5E6F7G8H9J0K",
           *         "at": "2026-11-21T05:25:00Z",
           *         "note": "현장 확인 중"
           *       }
           *     }
           */
          'application/json': components['schemas']['AlarmAckResult'];
        };
      };
      /** @description VALIDATION_FAILED */
      400: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  E3: {
    parameters: {
      query?: {
        deviceId?: string;
        status?: string;
      };
      header?: {
        'X-Request-Id'?: string;
      };
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "items": [
           *         {
           *           "requestId": "cr_01JD3V0A2B3C4D5E6F7G8H9J0K",
           *           "deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K",
           *           "command": {
           *             "name": "MAX DEMAND W RESET",
           *             "register": 1101,
           *             "address": 1100,
           *             "fc": 5,
           *             "value": 65280
           *           },
           *           "reason": "엔지니어 요청: 월 점검 후 최대 수요전력 초기화",
           *           "evidence": {
           *             "page": 1,
           *             "row": 16,
           *             "text": "1101 1100 2 MAX DEMAND W RESET - - F001 W -"
           *           },
           *           "impact": "최대 수요전력 기록만 0. 누적 전력량은 그대로",
           *           "risk": "low",
           *           "status": "pending",
           *           "proposedBy": "ops-agent",
           *           "decidedBy": null,
           *           "readback": null,
           *           "createdAt": "2026-11-21T05:30:00Z",
           *           "updatedAt": "2026-11-21T05:30:00Z",
           *           "audit": [
           *             {
           *               "ts": "2026-11-21T05:30:00Z",
           *               "actor": "ops-agent",
           *               "action": "proposed",
           *               "detail": null
           *             }
           *           ],
           *           "expiresAt": "2026-11-21T06:00:00Z",
           *           "deviceName": "PM-01",
           *           "floor": "3F",
           *           "version": 1
           *         }
           *       ],
           *       "blocked": [
           *         {
           *           "command": "Wh RESET",
           *           "reason": "누적 전력량을 지우는 위험 명령",
           *           "requestedAt": "2026-11-21T05:29:50Z"
           *         }
           *       ]
           *     }
           */
          'application/json': components['schemas']['ControlList'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  E4: {
    parameters: {
      query?: never;
      header: {
        'Idempotency-Key': string;
        'X-Request-Id'?: string;
        'X-XSRF-TOKEN': string;
      };
      path: {
        requestId: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        /**
         * @example {
         *       "decision": "approve",
         *       "note": "월 점검 일정과 맞춤"
         *     }
         */
        'application/json': components['schemas']['Decision'];
      };
    };
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "accepted": true,
           *       "status": "executing"
           *     }
           */
          'application/json': components['schemas']['DecisionResult'];
        };
      };
      /** @description NOT_APPROVED */
      403: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description DEVICE_OFFLINE */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  E5: {
    parameters: {
      query?: {
        since?: string;
      };
      header?: {
        'X-Request-Id'?: string;
      };
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "items": [
           *         {
           *           "notificationId": "ntf_01JD3W0A2B3C4D5E6F7G8H9J0K",
           *           "ts": "2026-11-21T05:20:00Z",
           *           "type": "alarm",
           *           "deviceId": "dev_01JD3S1A2B3C4D5E6F7G8H9J0K",
           *           "jobId": null,
           *           "title": "BMS / 3F / PM-01 · 역률 경보",
           *           "body": "역률 0.89 (기준 0.90)",
           *           "linkScreen": "control"
           *         }
           *       ]
           *     }
           */
          'application/json': components['schemas']['NotificationList'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  F1: {
    parameters: {
      query?: never;
      header?: {
        'X-Request-Id'?: string;
      };
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "items": [
           *         {
           *           "profileId": "prof_lselectric_gimac1000",
           *           "vendor": "LS ELECTRIC",
           *           "model": "GIMAC1000",
           *           "docVersion": "V4.4",
           *           "latestVersion": 1,
           *           "devicesCount": 1,
           *           "lastRegression": {
           *             "ts": "2026-11-21T06:00:00Z",
           *             "passRate": 1
           *           }
           *         }
           *       ]
           *     }
           */
          'application/json': components['schemas']['ProfileList'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  F2: {
    parameters: {
      query?: {
        /** @description 이 판의 포인트 목록을 points로 돌려준다 (v1.6). 없는 판이면 404 */
        version?: number;
      };
      header?: {
        'X-Request-Id'?: string;
      };
      path: {
        profileId: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "profileId": "prof_lselectric_gimac1000",
           *       "vendor": "LS ELECTRIC",
           *       "model": "GIMAC1000",
           *       "docVersion": "V4.4",
           *       "versions": [
           *         {
           *           "version": 1,
           *           "createdAt": "2026-11-21T05:02:00Z",
           *           "createdBy": "engineer-01",
           *           "reason": "approved",
           *           "pointsCount": 41
           *         }
           *       ],
           *       "memory": [
           *         {
           *           "key": "poll_ms",
           *           "value": "1000"
           *         }
           *       ],
           *       "selectedVersion": null,
           *       "points": null
           *     }
           */
          'application/json': components['schemas']['ProfileDetail'];
        };
      };
      /** @description NOT_FOUND */
      404: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  F3: {
    parameters: {
      query?: never;
      header: {
        'X-Request-Id'?: string;
        'X-XSRF-TOKEN': string;
      };
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        /**
         * @example {
         *       "connection": {
         *         "transport": "modbus_tcp",
         *         "host": "10.0.3.21",
         *         "port": 5020,
         *         "slaveId": 1,
         *         "baud": null,
         *         "parity": null,
         *         "deviceInstance": null,
         *         "pollMs": 1000
         *       }
         *     }
         */
        'application/json': components['schemas']['IdentifyRequest'];
      };
    };
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "vendor": "LS ELECTRIC",
           *       "model": "GIMAC1000",
           *       "version": "virtual-1.0",
           *       "method": "modbus_43",
           *       "candidates": [
           *         {
           *           "profileId": "prof_lselectric_gimac1000",
           *           "version": 1,
           *           "score": 1
           *         }
           *       ]
           *     }
           */
          'application/json': components['schemas']['IdentifyResult'];
        };
      };
      /** @description DEVICE_OFFLINE */
      409: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description RATE_LIMITED */
      429: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description UPSTREAM_TIMEOUT */
      504: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  G1: {
    parameters: {
      query?: never;
      header?: {
        'X-Request-Id'?: string;
      };
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description Success */
      200: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content: {
          /**
           * @example {
           *       "userId": "usr_01JD3Z0A2B3C4D5E6F7G8H9J0K",
           *       "email": "engineer@example.com",
           *       "name": "김엔지",
           *       "pictureUrl": null,
           *       "role": "admin",
           *       "createdAt": "2026-11-21T01:00:00Z"
           *     }
           */
          'application/json': components['schemas']['Me'];
        };
      };
      /** @description UNAUTHENTICATED */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
  G2: {
    parameters: {
      query?: never;
      header: {
        'X-Request-Id'?: string;
        'X-XSRF-TOKEN': string;
      };
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description No Content */
      204: {
        headers: {
          /** @description Request correlation ID */
          'X-Request-Id'?: string;
          [name: string]: unknown;
        };
        content?: never;
      };
      /** @description UNAUTHENTICATED */
      401: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description INTERNAL */
      500: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
      /** @description Problem Details */
      default: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          'application/problem+json': components['schemas']['Problem'];
        };
      };
    };
  };
}
