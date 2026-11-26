import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as iot from 'aws-cdk-lib/aws-iot';
import * as cr from 'aws-cdk-lib/custom-resources';
import { NagSuppressions } from 'cdk-nag';
import { Construct } from 'constructs';

/**
 * AutoBridge-IoT — 텔레메트리 규칙 → autobridge_telemetry · 게이트웨이 Thing · 데이터 끝점 (IoT 이름 · 주제 · Shadow는
 * docs/contracts/README.md · docs/infra/interfaces.md "IoT")
 * 게이트웨이 · 가상 미터는 MQTT over WebSocket + SigV4(작업 역할)로 붙으므로 IoT 정책 · 인증서가 없음
 */
export class IotStack extends cdk.Stack {
  /** 계정의 IoT 데이터 끝점(iot:Data-ATS) — AUTOBRIDGE_IOT_ENDPOINT */
  readonly endpoint: string;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);
    new iot.CfnThing(this, 'Gateway', { thingName: 'autobridge-gateway-main' });

    const ruleRole = new iam.Role(this, 'TelemetryRuleRole', {
      roleName: 'autobridge-iot-telemetry-rule',
      assumedBy: new iam.ServicePrincipal('iot.amazonaws.com'),
    });
    ruleRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:PutItem'],
        resources: [
          this.formatArn({
            service: 'dynamodb',
            resource: 'table',
            resourceName: 'autobridge_telemetry',
          }),
        ],
      }),
    );
    // 지표(AutoBridge/Meter)는 규칙으로 보내지 않음 — 메시지마다 PutMetricData를 부르면 비용이 큼
    new iot.CfnTopicRule(this, 'TelemetryRule', {
      ruleName: 'autobridge_telemetry_rule',
      topicRulePayload: {
        sql: "SELECT *, tsMs/1000 + 86400 AS ttl FROM 'autobridge/+/+/telemetry'",
        awsIotSqlVersion: '2016-03-23',
        ruleDisabled: false,
        actions: [
          {
            dynamoDBv2: {
              putItem: { tableName: 'autobridge_telemetry' },
              roleArn: ruleRole.roleArn,
            },
          },
        ],
      },
    });

    const describe = new cr.AwsCustomResource(this, 'Endpoint', {
      onUpdate: {
        service: 'Iot',
        action: 'describeEndpoint',
        parameters: { endpointType: 'iot:Data-ATS' },
        physicalResourceId: cr.PhysicalResourceId.of('autobridge-iot-endpoint'),
      },
      policy: cr.AwsCustomResourcePolicy.fromStatements([
        new iam.PolicyStatement({ actions: ['iot:DescribeEndpoint'], resources: ['*'] }),
      ]),
      installLatestAwsSdk: false,
    });
    this.endpoint = describe.getResponseField('endpointAddress');
    new cdk.CfnOutput(this, 'IotEndpoint', { value: this.endpoint });

    NagSuppressions.addResourceSuppressions(
      describe,
      [
        {
          id: 'AwsSolutions-IAM5',
          reason: 'iot:DescribeEndpoint는 자원 단위 권한을 지원하지 않음',
        },
      ],
      true,
    );
    // AwsCustomResource 공급자 Lambda (CDK 내장, 코드 · 역할을 고칠 수 없음)
    NagSuppressions.addResourceSuppressionsByPath(
      this,
      `/${this.stackName}/AWS679f53fac002430cb0da5b7982bd2287`,
      [
        { id: 'AwsSolutions-IAM4', reason: 'CDK 내장 AwsCustomResource 공급자의 기본 실행 정책' },
        {
          id: 'AwsSolutions-L1',
          reason: 'CDK 내장 AwsCustomResource 공급자의 런타임은 CDK 버전이 정함',
        },
      ],
      true,
    );
  }
}
