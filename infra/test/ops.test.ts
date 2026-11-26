import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { ALARM_RULE_SQL, OpsStack } from '../lib/stacks/ops';
import { built, env, statements } from './app';

const { ops } = built;

describe('AutoBridge-Ops', () => {
  const o = Template.fromStack(ops);
  test('SNS autobridge-alerts → autobridge-alert:live 구독 · 경보 2개가 이 주제로', () => {
    o.hasResourceProperties('AWS::SNS::Topic', { TopicName: 'autobridge-alerts' });
    o.hasResourceProperties('AWS::SNS::Subscription', {
      Protocol: 'lambda',
      Endpoint: {
        'Fn::Join': [
          '',
          Match.arrayWith([Match.stringLikeRegexp(':function:autobridge-alert:live$')]),
        ],
      },
    });
    o.resourceCountIs('AWS::CloudWatch::Alarm', 3);
    o.allResourcesProperties('AWS::CloudWatch::Alarm', {
      AlarmActions: [{ Ref: Match.stringLikeRegexp('Alerts') }],
    });
    o.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'autobridge-meter-pf-low',
      Threshold: 0.9,
      Metrics: [Match.objectLike({ Expression: 'SELECT MIN(pf) FROM "AutoBridge/Meter"' })],
    });
    o.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'autobridge-pipeline-failed',
      MetricName: 'ExecutionsFailed',
    });
    o.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'autobridge-alert-failed',
      Dimensions: [{ Name: 'QueueName', Value: 'autobridge-alert-failed' }],
    });
  });
  test('IoT 규칙 — 경보 비트 · 범위 벗어남 Telemetry를 그대로 autobridge-alert:live로, 호출 권한 · 오류 로그', () => {
    expect(ALARM_RULE_SQL).toBe(
      "SELECT * FROM 'autobridge/+/+/telemetry' " +
        "WHERE alarms.pf = true OR alarms.freq = true OR alarms.thd = true OR status = 'out_of_range'",
    );
    o.hasResourceProperties('AWS::IoT::TopicRule', {
      RuleName: 'autobridge_alarm_rule',
      TopicRulePayload: Match.objectLike({
        Sql: ALARM_RULE_SQL,
        Actions: [
          {
            Lambda: {
              FunctionArn: {
                'Fn::Join': [
                  '',
                  Match.arrayWith([Match.stringLikeRegexp(':function:autobridge-alert:live$')]),
                ],
              },
            },
          },
        ],
        ErrorAction: { CloudwatchLogs: Match.objectLike({ LogGroupName: Match.anyValue() }) },
      }),
    });
    o.hasResourceProperties('AWS::Lambda::Permission', {
      Principal: 'iot.amazonaws.com',
      SourceArn: { 'Fn::GetAtt': ['AlarmRule', 'Arn'] },
      FunctionName: {
        'Fn::Join': [
          '',
          Match.arrayWith([Match.stringLikeRegexp(':function:autobridge-alert:live$')]),
        ],
      },
    });
  });
  test('Budgets 50 · 100 · 150달러 — 크레딧 제외', () => {
    o.hasResourceProperties('AWS::Budgets::Budget', {
      Budget: Match.objectLike({
        CostTypes: { IncludeCredit: false, IncludeRefund: false },
        TimeUnit: 'MONTHLY',
      }),
      NotificationsWithSubscribers: [50, 100, 150].map((v) =>
        Match.objectLike({ Notification: Match.objectLike({ Threshold: v }) }),
      ),
    });
  });
  test('정기 시험 Scheduler → autobridge-pipeline entry=regression (기본 켬 · 컨텍스트로 끔)', () => {
    o.hasResourceProperties('AWS::Scheduler::Schedule', {
      Name: 'autobridge-regression',
      State: 'ENABLED',
      ScheduleExpressionTimezone: 'Asia/Seoul',
      Target: Match.objectLike({
        Arn: {
          'Fn::Join': [
            '',
            Match.arrayWith([Match.stringLikeRegexp(':stateMachine:autobridge-pipeline$')]),
          ],
        },
        Input: Match.stringLikeRegexp('"entry":"regression"'),
      }),
    });
    const off = new OpsStack(
      new cdk.App({ context: { 'autobridge:regressionSchedule': 'DISABLED' } }),
      'O',
      { env },
    );
    Template.fromStack(off).hasResourceProperties('AWS::Scheduler::Schedule', {
      State: 'DISABLED',
    });
    expect(statements(o, 'SchedulerRole')).toEqual([
      ['states:StartExecution', expect.stringContaining('autobridge-pipeline')],
    ]);
  });
});
