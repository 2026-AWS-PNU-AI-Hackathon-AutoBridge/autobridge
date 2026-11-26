import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import {
  ALERT_TIMEOUT_S,
  PIPELINE_TIMEOUT_MIN,
  PipelineStack,
  STEPS,
} from '../lib/stacks/pipeline';
import { built, env } from './app';

const { pipeline } = built;

describe('AutoBridge-Pipeline', () => {
  const p = Template.fromStack(pipeline);
  const definition = (t: Template) =>
    JSON.stringify(
      Object.values(t.findResources('AWS::StepFunctions::StateMachine'))[0].Properties
        .DefinitionString,
    );
  test('Lambda 10개 — steps 이미지 · 단계별 핸들러 · X-Ray · 별칭 live', () => {
    p.resourceCountIs('AWS::Lambda::Function', 10);
    p.resourceCountIs('AWS::Lambda::Alias', 10);
    p.allResourcesProperties('AWS::Lambda::Alias', { Name: 'live' });
    for (const s of STEPS) {
      p.hasResourceProperties('AWS::Lambda::Function', {
        FunctionName: `autobridge-step-${s}`,
        PackageType: 'Image',
        Timeout: ['parse', 'standardize'].includes(s) ? 900 : 600,
        TracingConfig: { Mode: 'Active' },
        LoggingConfig: {
          LogFormat: 'JSON',
          ApplicationLogLevel: 'INFO',
          SystemLogLevel: 'WARN',
          LogGroup: Match.anyValue(),
        },
        ImageConfig: { Command: [`autobridge_ai.pipeline.handlers.${s}`] },
      });
    }
    p.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'autobridge-alert',
      Timeout: ALERT_TIMEOUT_S,
    });
    expect(ALERT_TIMEOUT_S).toBeGreaterThanOrEqual(180 + 30); // 운영 Agent Runtime 대기(최대 180초) + 기록
  });
  test('경보 Lambda 비동기 호출 — 재시도 2번, 실패 이벤트는 autobridge-alert-failed 큐', () => {
    p.hasResourceProperties('AWS::SQS::Queue', { QueueName: 'autobridge-alert-failed' });
    p.hasResourceProperties('AWS::Lambda::EventInvokeConfig', {
      MaximumRetryAttempts: 2,
      DestinationConfig: {
        OnFailure: {
          Destination: { 'Fn::GetAtt': [Match.stringLikeRegexp('AlertFailed'), 'Arn'] },
        },
      },
    });
  });
  test('이미지 태그가 바뀌면 버전이 바뀜 (tag:steps)', () => {
    const version = (tag?: string) => {
      const t = Template.fromStack(
        new PipelineStack(new cdk.App({ context: tag ? { 'tag:steps': tag } : {} }), 'P', {
          env,
          runtimes: { repair: 'r', ops: 'o' },
        }),
      );
      const fn = Object.values(
        t.findResources('AWS::Lambda::Function', {
          Properties: { FunctionName: 'autobridge-step-inspect' },
        }),
      )[0];
      expect(JSON.stringify(fn.Properties.Code)).toContain(`autobridge-steps:${tag ?? 'none'}`);
      return Object.keys(t.findResources('AWS::Lambda::Version')).sort().join();
    };
    expect(version('a1')).not.toEqual(version('b2'));
    version();
  });
  /** 상태 머신 정의 JSON — 토큰(ARN) 자리는 "REF" 글자로 */
  const states = () => {
    const parts = Object.values(p.findResources('AWS::StepFunctions::StateMachine'))[0].Properties
      .DefinitionString['Fn::Join'][1];
    return JSON.parse(parts.map((x: unknown) => (typeof x === 'string' ? x : 'REF')).join(''));
  };
  test('상태 머신 autobridge-pipeline — X-Ray · ParsePages 동시 4 · Choice · Catch → Fail', () => {
    p.hasResourceProperties('AWS::StepFunctions::StateMachine', {
      StateMachineName: 'autobridge-pipeline',
      TracingConfiguration: { Enabled: true },
    });
    const d = definition(p);
    expect(d).toContain('\\"MaxConcurrency\\":4');
    expect(d).toContain('$states.input.attempt < 3');
    for (const st of [
      'Inspect',
      'ParsePages',
      'Standardize',
      'Validate',
      'Generate',
      'TwinTest',
      'Repair',
      'Finish',
      'NeedsHuman',
      'Fail',
      'Regression',
    ]) {
      expect(d).toContain(`\\"${st}\\":{`);
    }
  });
  test('시간 한도 — 수리는 45분이 지나면 더 시작하지 않고, 실행 한도는 그 뒤 수리 한 바퀴 + finish보다 길게', () => {
    const def = states();
    expect(def.TimeoutSeconds).toBe(PIPELINE_TIMEOUT_MIN * 60);
    expect(def.States.Passed.Choices[1].Condition).toContain(
      '$toMillis($states.context.Execution.StartTime)) < 2700000',
    );
    expect(PIPELINE_TIMEOUT_MIN * 60).toBeGreaterThan(45 * 60 + 4 * 600 + 600);
    for (const [name, st] of Object.entries(def.States) as [
      string,
      { Type: string; Catch?: unknown },
    ][]) {
      if (st.Type === 'Task' && !['Fail', 'Regression'].includes(name))
        expect([name, st.Catch]).toEqual([name, expect.anything()]);
    }
  });
  test('정기 시험(entry=regression)은 Regression 단계(twintest Lambda) → 성공, 작업 단계를 거치지 않음', () => {
    const def = states().States;
    expect(def.Entry.Choices[0]).toEqual({
      Condition: '{% $states.input.entry = "regression" %}',
      Next: 'Regression',
    });
    expect(def.Regression.Next).toBe('RegressionDone');
    expect(def.Regression.Catch).toBeUndefined();
    expect(def.Passed.Choices[0].Condition).toBe('{% $states.input.passed = true %}');
    expect(def.Fail.Retry).toEqual([
      expect.objectContaining({ ErrorEquals: ['States.ALL'], MaxAttempts: 2 }),
    ]);
  });
});
