import * as cdk from 'aws-cdk-lib';
import * as budgets from 'aws-cdk-lib/aws-budgets';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as actions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as iot from 'aws-cdk-lib/aws-iot';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as subs from 'aws-cdk-lib/aws-sns-subscriptions';
import { NagSuppressions } from 'cdk-nag';
import { Construct } from 'constructs';
import { names } from '../config/names';

/** Budgets 알림 (달러, 크레딧을 제외한 실제 비용) */
export const BUDGET_ALERTS = [50, 100, 150];
/** 역률 경보 기준 — 화면 알림 예 "역률 0.89 (기준 0.90)" */
const PF_MIN = 0.9;
/** 경보 처리 Lambda로 보낼 Telemetry — 경보 비트(docs/contracts/messages.schema.json Telemetry.alarms)나 범위 벗어남 */
export const ALARM_RULE_SQL =
  "SELECT * FROM 'autobridge/+/+/telemetry' " +
  "WHERE alarms.pf = true OR alarms.freq = true OR alarms.thd = true OR status = 'out_of_range'";

/**
 * AutoBridge-Ops — 경보 경로 · CloudWatch 경보 · Budgets · 정기 시험 Scheduler
 *   Telemetry(경보 비트 · 범위 벗어남) → IoT 규칙 → autobridge-alert:live  (입력: Telemetry 그대로)
 *   CloudWatch 경보 · Budgets → SNS autobridge-alerts → autobridge-alert:live (입력: SNS 이벤트) · 사람 구독
 * 다른 스택은 이름으로만 참조 (파이프라인 · 경보 Lambda) — 마지막에 배포
 */
export class OpsStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);
    const n = names(this);

    const topic = new sns.Topic(this, 'Alerts', {
      topicName: 'autobridge-alerts',
      enforceSSL: true,
    });
    for (const service of ['cloudwatch.amazonaws.com', 'budgets.amazonaws.com']) {
      topic.addToResourcePolicy(
        new iam.PolicyStatement({
          actions: ['sns:Publish'],
          resources: [topic.topicArn],
          principals: [new iam.ServicePrincipal(service)],
          conditions: { StringEquals: { 'aws:SourceAccount': this.account } },
        }),
      );
    }
    // 경보 처리 Lambda(Pipeline 스택)의 별칭 live — 휴대폰 · 메일 구독은 사람이 추가 (번호 · 주소를 레포에 두지 않음)
    const alertArn = n.arn('lambda', 'function:autobridge-alert:live');
    const alert = lambda.Function.fromFunctionAttributes(this, 'AlertFn', {
      functionArn: alertArn,
      sameEnvironment: true,
    });
    topic.addSubscription(new subs.LambdaSubscription(alert));

    // 현장 경보 — IoT 규칙이 Telemetry를 그대로 넘김. 호출 자체가 실패하면(권한 · 제한) 규칙 오류 로그에 남김
    const ruleErrors = new logs.LogGroup(this, 'AlarmRuleErrors', {
      logGroupName: '/autobridge/iot-alarm-rule-errors',
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const ruleRole = new iam.Role(this, 'AlarmRuleRole', {
      roleName: 'autobridge-iot-alarm-rule',
      assumedBy: new iam.ServicePrincipal('iot.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': this.account } },
      }),
    });
    ruleErrors.grantWrite(ruleRole);
    const alarmRule = new iot.CfnTopicRule(this, 'AlarmRule', {
      ruleName: 'autobridge_alarm_rule',
      topicRulePayload: {
        sql: ALARM_RULE_SQL,
        awsIotSqlVersion: '2016-03-23',
        ruleDisabled: false,
        actions: [{ lambda: { functionArn: alertArn } }],
        errorAction: {
          cloudwatchLogs: { logGroupName: ruleErrors.logGroupName, roleArn: ruleRole.roleArn },
        },
      },
    });
    new lambda.CfnPermission(this, 'AlarmRuleInvoke', {
      action: 'lambda:InvokeFunction',
      functionName: alertArn,
      principal: 'iot.amazonaws.com',
      sourceArn: alarmRule.attrArn,
      sourceAccount: this.account,
    });

    const alarm = (
      id: string,
      props: Omit<cloudwatch.AlarmProps, 'alarmName' | 'treatMissingData'>,
    ) => {
      const a = new cloudwatch.Alarm(this, id, {
        alarmName: `autobridge-${id}`,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        ...props,
      });
      a.addAlarmAction(new actions.SnsAction(topic));
      return a;
    };
    // 게이트웨이가 10초 묶음으로 보내는 현장 지표 (AutoBridge/Meter) — 설비 차원과 상관없이 가장 낮은 역률
    alarm('meter-pf-low', {
      alarmDescription: `Power factor below ${PF_MIN} (AutoBridge/Meter pf)`, // 역률이 기준 아래 (설명 칸은 ASCII만)
      metric: new cloudwatch.MathExpression({
        expression: 'SELECT MIN(pf) FROM "AutoBridge/Meter"',
        period: cdk.Duration.minutes(1),
        label: 'pf',
      }),
      threshold: PF_MIN,
      comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
      evaluationPeriods: 1,
    });
    alarm('pipeline-failed', {
      alarmDescription: 'autobridge-pipeline execution failed', // 파이프라인 실행 실패
      metric: new cloudwatch.Metric({
        namespace: 'AWS/States',
        metricName: 'ExecutionsFailed',
        statistic: 'Sum',
        period: cdk.Duration.minutes(5),
        dimensionsMap: { StateMachineArn: n.pipeline },
      }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 1,
    });

    alarm('alert-failed', {
      alarmDescription:
        'autobridge-alert events failed after retries (autobridge-alert-failed queue)',
      metric: new cloudwatch.Metric({
        namespace: 'AWS/SQS',
        metricName: 'ApproximateNumberOfMessagesVisible',
        statistic: 'Maximum',
        period: cdk.Duration.minutes(5),
        dimensionsMap: { QueueName: 'autobridge-alert-failed' },
      }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 1,
    });

    new budgets.CfnBudget(this, 'Budget', {
      budget: {
        budgetName: 'autobridge-monthly',
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: { amount: Math.max(...BUDGET_ALERTS), unit: 'USD' },
        costTypes: { includeCredit: false, includeRefund: false },
      },
      notificationsWithSubscribers: BUDGET_ALERTS.map((amount) => ({
        notification: {
          notificationType: 'ACTUAL',
          comparisonOperator: 'GREATER_THAN',
          threshold: amount,
          thresholdType: 'ABSOLUTE_VALUE',
        },
        subscribers: [{ subscriptionType: 'SNS', address: topic.topicArn }],
      })),
    });

    // 정기 시험 — Scheduler → autobridge-pipeline(entry=regression, 상태 머신의 Regression 단계). 컨텍스트
    // autobridge:regressionSchedule=DISABLED로 끔
    const schedulerRole = new iam.Role(this, 'SchedulerRole', {
      roleName: 'autobridge-scheduler',
      assumedBy: new iam.ServicePrincipal('scheduler.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': this.account } },
      }),
    });
    schedulerRole.addToPolicy(
      new iam.PolicyStatement({ actions: ['states:StartExecution'], resources: [n.pipeline] }),
    );
    new scheduler.CfnSchedule(this, 'Regression', {
      name: 'autobridge-regression',
      description: 'Daily re-test of registered profiles to autobridge_regression (D2)', // 등록된 프로파일 정기 재시험
      scheduleExpression: 'cron(0 3 * * ? *)',
      scheduleExpressionTimezone: 'Asia/Seoul',
      flexibleTimeWindow: { mode: 'OFF' },
      state:
        this.node.tryGetContext('autobridge:regressionSchedule') === 'DISABLED'
          ? 'DISABLED'
          : 'ENABLED',
      target: {
        arn: n.pipeline,
        roleArn: schedulerRole.roleArn,
        input: JSON.stringify({
          jobId: 'regression-<aws.scheduler.execution-id>',
          entry: 'regression',
          fault: null,
          deviceId: null,
        }),
      },
    });

    NagSuppressions.addResourceSuppressions(
      ruleRole,
      [
        {
          id: 'AwsSolutions-IAM5',
          reason: '규칙 오류 로그 그룹 하나의 로그 스트림(:*) — 스트림 이름은 IoT가 정함',
        },
      ],
      true,
    );
    NagSuppressions.addResourceSuppressions(topic, [
      {
        id: 'AwsSolutions-SNS2',
        reason:
          'CloudWatch 경보 · Budgets가 aws/sns 키로 암호화된 주제에 보내지 못함 — 고객 키 비용 대신 경보 내용만 담음',
      },
    ]);
  }
}
