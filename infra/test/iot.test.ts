import { Match, Template } from 'aws-cdk-lib/assertions';
import { built, statements } from './app';

const { iot } = built;

describe('AutoBridge-IoT', () => {
  const i = Template.fromStack(iot);
  test('규칙 autobridge_telemetry_rule → DynamoDB autobridge_telemetry (PutItem 역할)', () => {
    i.hasResourceProperties('AWS::IoT::TopicRule', {
      RuleName: 'autobridge_telemetry_rule',
      TopicRulePayload: Match.objectLike({
        Sql: "SELECT *, tsMs/1000 + 86400 AS ttl FROM 'autobridge/+/+/telemetry'",
        Actions: [
          {
            DynamoDBv2: {
              PutItem: { TableName: 'autobridge_telemetry' },
              RoleArn: Match.anyValue(),
            },
          },
        ],
      }),
    });
    expect(statements(i, 'TelemetryRuleRole')).toEqual([
      ['dynamodb:PutItem', expect.stringContaining('table/autobridge_telemetry')],
    ]);
  });
  test('게이트웨이 Thing · IoT 정책 · 인증서 없음(SigV4)', () => {
    i.hasResourceProperties('AWS::IoT::Thing', { ThingName: 'autobridge-gateway-main' });
    i.resourceCountIs('AWS::IoT::Policy', 0);
    i.resourceCountIs('AWS::IoT::Certificate', 0);
    i.hasOutput('IotEndpoint', {});
  });
});
