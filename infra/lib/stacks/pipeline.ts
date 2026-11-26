import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as destinations from 'aws-cdk-lib/aws-lambda-destinations';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as tasks from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { NagSuppressions } from 'cdk-nag';
import { Construct } from 'constructs';
import { dataEnv } from '../config/env';
import { names, PIPELINE_NAME } from '../config/names';
import { imageTag, logGroup, repository } from '../constructs/service';
import type { Agent } from './agent';
import { grantAi } from './ai-services';

/** 단계 Lambda 9개 — autobridge-step-<이름>, 핸들러 autobridge_ai.pipeline.handlers.<이름> */
export const STEPS = [
  'inspect',
  'parse',
  'standardize',
  'validate',
  'generate',
  'twintest',
  'repair',
  'finish',
  'fail',
] as const;
type Step = (typeof STEPS)[number];
/** Repair 반복 상한 (docs/infra/resources.md "파이프라인") — ai MAX_REPAIR와 같아야 함 (ai 계약 시험이 이 줄을 읽어 확인) */
export const MAX_ATTEMPT = 3;
/** 단계 한도(초). ai 계약 시험이 이 줄들을 읽는다 — 이름 · 한 줄 선언을 바꾸면 그 시험도 고친다 */
export const STEP_TIMEOUT_S = 600;
/** parse · standardize는 남은 쪽 묶음을 이어 읽어 Lambda 최대값. ai의 묶음 점유 만료(CLAIM_S)는 이보다 길어야 한다 */
export const LONG_STEPS: readonly Step[] = ['parse', 'standardize'];
export const LONG_TIMEOUT_S = 900;

/** 단계마다 같은 함수를 불러 Record<Step, T>를 만든다 — 빠지거나 남는 단계는 satisfies가 컴파일 때 잡음 (STEPS 순서) */
const mapSteps = <T>(make: (s: Step) => T): Record<Step, T> =>
  ({
    inspect: make('inspect'),
    parse: make('parse'),
    standardize: make('standardize'),
    validate: make('validate'),
    generate: make('generate'),
    twintest: make('twintest'),
    repair: make('repair'),
    finish: make('finish'),
    fail: make('fail'),
  }) satisfies Record<Step, T>;
/** 경보 처리 — 운영 Agent Runtime 대기(최대 180초)에 진단 기록 여유 */
export const ALERT_TIMEOUT_S = 240;
/**
 * 실행이 이 시간을 넘기면 수리를 더 시작하지 않고 사람 확인(needs_human)으로 끝냄.
 * 넘긴 뒤에도 수리 한 바퀴(4단계) + finish까지 끝나도록 상태 머신 한도를 잡는다 — 한도에 걸리면 Catch가 없어 작업이 running으로 남음
 */
const REPAIR_BUDGET_MIN = 45;
export const PIPELINE_TIMEOUT_MIN =
  REPAIR_BUDGET_MIN + (4 * STEP_TIMEOUT_S + STEP_TIMEOUT_S) / 60 + 25;

export interface PipelineStackProps extends cdk.StackProps {
  /** 파이프라인 · 경보 Lambda가 부르는 Runtime ARN (Agent 스택) */
  readonly runtimes: Record<Agent, string>;
}

/**
 * AutoBridge-Pipeline — Lambda 10개(steps 이미지 · currentVersion + 별칭 live) · Step Functions
 * autobridge-pipeline (ai CI도 배포)
 * 입력 PipelineInput, 단계 출력 StepOutput을 상태에 더함(JSONata). 단계 오류 · 시간 초과는 모두 Catch → fail 단계(작업을
 * failed로)
 */
export class PipelineStack extends cdk.Stack {
  readonly stateMachine: sfn.StateMachine;
  readonly alert: lambda.Alias;

  constructor(scope: Construct, id: string, props: PipelineStackProps) {
    super(scope, id, props);
    const n = names(this);
    const repo = repository(this, 'steps');
    const tag = imageTag(this, 'steps');
    const fn = (name: string, handler: string, timeout: number, memorySize = 1024) => {
      const f = new lambda.DockerImageFunction(this, name, {
        functionName: `autobridge-${name}`,
        code: lambda.DockerImageCode.fromEcr(repo, {
          tagOrDigest: tag,
          cmd: [`autobridge_ai.pipeline.handlers.${handler}`],
        }),
        architecture: lambda.Architecture.X86_64,
        timeout: cdk.Duration.seconds(timeout),
        memorySize,
        tracing: lambda.Tracing.ACTIVE,
        logGroup: logGroup(this, name),
        loggingFormat: lambda.LoggingFormat.JSON, // ai 로거가 JSON 한 줄로 남기고, INFO(토큰 · 비용 기록)가 버려지지 않게
        applicationLogLevelV2: lambda.ApplicationLogLevel.INFO,
        systemLogLevelV2: lambda.SystemLogLevel.WARN,
        environment: {
          ...dataEnv(n.bucket),
          AUTOBRIDGE_REPAIR_RUNTIME_ARN: props.runtimes.repair,
          AUTOBRIDGE_OPS_RUNTIME_ARN: props.runtimes.ops,
        },
      });
      grantAi(f, this);
      NagSuppressions.addResourceSuppressions(
        f,
        [
          { id: 'AwsSolutions-IAM4', reason: 'AWSLambdaBasicExecutionRole — 로그 쓰기만' },
          {
            id: 'AwsSolutions-IAM5',
            reason:
              'grantAi와 같음 — 이름 접두사 · 버킷 안 객체 · 모델 목록, X-Ray · Textract는 자원 단위 권한 없음',
          },
        ],
        true,
      );
      // 이미지 태그가 템플릿에 값으로 들어가 태그가 바뀌면 새 버전이 생기고 live가 옮겨 감
      return new lambda.Alias(this, `${name}-live`, {
        aliasName: 'live',
        version: f.currentVersion,
      });
    };
    const steps = mapSteps((s) =>
      fn(
        `step-${s}`,
        s,
        LONG_STEPS.includes(s) ? LONG_TIMEOUT_S : STEP_TIMEOUT_S,
        s === 'parse' ? 2048 : 1024,
      ),
    );

    // 경보 처리 — IoT 규칙(경보 비트 · 범위 벗어남 Telemetry)과 SNS(CloudWatch 경보 · Budgets)가 비동기로 부름 (Ops 스택).
    // 재시도 2번까지 실패한 이벤트는 큐에 남김 — Ops 스택이 쌓이면 경보
    this.alert = fn('alert', 'alert', ALERT_TIMEOUT_S);
    this.alert.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['sns:Publish'],
        resources: [n.arn('sns', 'autobridge-alerts')],
      }),
    );
    const alertFailed = new sqs.Queue(this, 'AlertFailed', {
      queueName: 'autobridge-alert-failed',
      enforceSSL: true,
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      retentionPeriod: cdk.Duration.days(14),
    });
    this.alert.configureAsyncInvoke({
      retryAttempts: 2,
      onFailure: new destinations.SqsDestination(alertFailed),
    });
    NagSuppressions.addResourceSuppressions(alertFailed, [
      { id: 'AwsSolutions-SQS3', reason: '이 큐가 경보 Lambda의 실패 이벤트 보관함(DLQ)' },
    ]);

    const invoke = (id: string, step: Step) => {
      const t = tasks.LambdaInvoke.jsonata(this, id, {
        lambdaFunction: steps[step],
        retryOnServiceExceptions: false,
        outputs: '{% $merge([$states.input, $states.result.Payload]) %}',
      });
      return t.addRetry({
        errors: [
          'Lambda.ServiceException',
          'Lambda.AWSLambdaException',
          'Lambda.SdkClientException',
        ],
        maxAttempts: 1,
      });
    };
    // Fail 입력은 {message: PipelineInput(+ StepOutput), error: {Error, Cause}}. 실패 기록이 일시 오류로 빠지지 않게
    // 재시도
    const failTask = tasks.LambdaInvoke.jsonata(this, 'Fail', {
      lambdaFunction: steps.fail,
      retryOnServiceExceptions: false,
      payload: sfn.TaskInput.fromText(
        '{% {"message": $sift($states.input, function($v, $k) { $k != "error" }), "error": $states.input.error} %}',
      ),
    });
    failTask.addRetry({
      errors: ['States.ALL'],
      maxAttempts: 2,
      interval: cdk.Duration.seconds(5),
      backoffRate: 2,
    });
    const fail = failTask.next(sfn.Fail.jsonata(this, 'Failed'));
    const catchTo = <T extends sfn.TaskStateBase | sfn.Map>(s: T) =>
      s.addCatch(fail, {
        outputs: '{% $merge([$states.input, {"error": $states.errorOutput}]) %}',
      }) as T;

    const finish = catchTo(invoke('Finish', 'finish')).next(sfn.Succeed.jsonata(this, 'Done'));
    const needsHuman = catchTo(invoke('NeedsHuman', 'finish')).next(
      sfn.Succeed.jsonata(this, 'GaveUp'),
    );
    const validate = catchTo(invoke('Validate', 'validate'));
    const twinTest = catchTo(invoke('TwinTest', 'twintest'));
    const parsePages = catchTo(
      sfn.Map.jsonata(this, 'ParsePages', {
        items: sfn.ProvideItems.jsonArray([0, 1, 2, 3]), // parse는 호출마다 남은 쪽 묶음을 모두 가져가 읽음 — 동시 4
        maxConcurrency: 4,
        jsonataItemSelector: '{% $states.input %}',
        outputs: '{% $states.input %}',
      }).itemProcessor(invoke('Parse', 'parse')),
    );

    const elapsedMs = '($millis() - $toMillis($states.context.Execution.StartTime))';
    validate
      .next(catchTo(invoke('Generate', 'generate')))
      .next(twinTest)
      .next(
        sfn.Choice.jsonata(this, 'Passed')
          .when(sfn.Condition.jsonata('{% $states.input.passed = true %}'), finish)
          .when(
            sfn.Condition.jsonata(
              `{% $states.input.attempt < ${MAX_ATTEMPT} and ${elapsedMs} < ${REPAIR_BUDGET_MIN * 60_000} %}`,
            ),
            catchTo(invoke('Repair', 'repair')).next(validate),
          )
          .otherwise(needsHuman),
      );
    const full = catchTo(invoke('Inspect', 'inspect'))
      .next(parsePages)
      .next(catchTo(invoke('Standardize', 'standardize')))
      .next(validate);
    // 정기 시험(Scheduler) — 작업이 없어 fail 단계를 부르지 않고, 실패하면 실행 실패(pipeline-failed 경보)로 남김
    const regression = invoke('Regression', 'twintest').next(
      sfn.Succeed.jsonata(this, 'RegressionDone'),
    );
    const entry = sfn.Choice.jsonata(this, 'Entry')
      .when(sfn.Condition.jsonata('{% $states.input.entry = "regression" %}'), regression)
      .when(sfn.Condition.jsonata('{% $states.input.entry = "twin_test" %}'), twinTest)
      .otherwise(full);

    this.stateMachine = new sfn.StateMachine(this, 'Pipeline', {
      stateMachineName: PIPELINE_NAME,
      queryLanguage: sfn.QueryLanguage.JSONATA,
      definitionBody: sfn.DefinitionBody.fromChainable(entry),
      timeout: cdk.Duration.minutes(PIPELINE_TIMEOUT_MIN),
      tracingEnabled: true,
      logs: { destination: logGroup(this, 'pipeline'), level: sfn.LogLevel.ALL },
    });
    NagSuppressions.addResourceSuppressions(
      this.stateMachine,
      [
        {
          id: 'AwsSolutions-IAM5',
          reason: 'CDK가 만든 별칭 live 호출(:*) · X-Ray · 로그 전달 권한 — 자원 단위 권한 없음',
        },
      ],
      true,
    );
  }
}
