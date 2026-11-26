import { Match, Template } from 'aws-cdk-lib/assertions';
import { built, statements } from './app';

const { agent, aiServices, pipeline } = built;

describe('AutoBridge-Agent', () => {
  const g = Template.fromStack(agent);
  test('Runtime 2개 — agent-runtime 이미지 · 퍼블릭 · 출력 ARN', () => {
    g.resourceCountIs('AWS::BedrockAgentCore::Runtime', 2);
    for (const [name, a] of [
      ['autobridge_repair', 'repair'],
      ['autobridge_ops', 'ops'],
    ]) {
      g.hasResourceProperties('AWS::BedrockAgentCore::Runtime', {
        AgentRuntimeName: name,
        NetworkConfiguration: { NetworkMode: 'PUBLIC' },
        AgentRuntimeArtifact: {
          ContainerConfiguration: {
            ContainerUri: Match.objectLike({
              'Fn::Join': [
                '',
                Match.arrayWith([Match.stringLikeRegexp('/autobridge-agent-runtime:none$')]),
              ],
            }),
          },
        },
        EnvironmentVariables: Match.objectLike({ AUTOBRIDGE_AGENT: a }),
      });
      g.hasOutput(`${a}RuntimeArn`, {});
    }
  });
  test('실행 역할 — Shadow · IoT 권한 없음, PutItem은 자기 테이블만', () => {
    for (const a of ['repairRole', 'opsRole']) {
      const st = statements(g, a);
      expect(st.map(([act]) => act).join()).not.toMatch(/iot:/);
      const put = st
        .filter(([act]) => act === 'dynamodb:PutItem')
        .map(([, r]) => r)
        .join();
      expect(put).not.toMatch(/autobridge_\*|autobridge_jobs|autobridge_telemetry/);
    }
    expect(
      statements(g, 'opsRole')
        .filter(([act]) => act === 'dynamodb:PutItem')
        .map(([, r]) => r)
        .join(),
    ).toMatch(
      /autobridge_diagnoses.*autobridge_control_requests.*autobridge_traces.*autobridge_notifications/,
    );
  });
  test('ai-api · 파이프라인 Lambda에 Runtime ARN 환경 변수', () => {
    const def = Object.values(
      Template.fromStack(aiServices).findResources('AWS::ECS::TaskDefinition', {
        Properties: { Family: 'autobridge-ai-api' },
      }),
    )[0];
    const names = def.Properties.ContainerDefinitions[0].Environment.map(
      (e: { Name: string }) => e.Name,
    );
    expect(names).toEqual(
      expect.arrayContaining(['AUTOBRIDGE_REPAIR_RUNTIME_ARN', 'AUTOBRIDGE_OPS_RUNTIME_ARN']),
    );
    Template.fromStack(pipeline).allResourcesProperties('AWS::Lambda::Function', {
      Environment: {
        Variables: Match.objectLike({
          AUTOBRIDGE_REPAIR_RUNTIME_ARN: Match.anyValue(),
          AUTOBRIDGE_OPS_RUNTIME_ARN: Match.anyValue(),
        }),
      },
    });
  });
});
