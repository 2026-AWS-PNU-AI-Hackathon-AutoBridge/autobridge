import { Match, Template } from 'aws-cdk-lib/assertions';
import { RUNTIME_LISTS } from '../lib/config/env';
import { built, statements } from './app';

const { aiServices } = built;

describe('AutoBridge-AiServices', () => {
  const a = Template.fromStack(aiServices);
  test('서비스 3개 — 회로 차단기 · Service Connect ai-api:8000 · edge-gateway:8090 · virtual-meter:5020', () => {
    a.resourceCountIs('AWS::ECS::Service', 3);
    a.allResourcesProperties('AWS::ECS::Service', {
      DeploymentConfiguration: Match.objectLike({
        DeploymentCircuitBreaker: { Enable: true, Rollback: true },
      }),
      NetworkConfiguration: {
        AwsvpcConfiguration: Match.objectLike({ AssignPublicIp: 'ENABLED' }),
      },
    });
    for (const [name, dns, port] of [
      ['ai-api', 'ai-api', 8000],
      ['edge', 'edge-gateway', 8090],
      ['meter', 'virtual-meter', 5020],
    ] as const) {
      a.hasResourceProperties('AWS::ECS::Service', {
        ServiceName: `autobridge-${name}`,
        ServiceConnectConfiguration: Match.objectLike({
          Services: [Match.objectLike({ ClientAliases: [{ DnsName: dns, Port: port }] })],
        }),
      });
    }
  });
  test('배포 비율 — edge · meter는 0/100(MQTT client ID 겹침 방지), ai-api는 100/200', () => {
    for (const [name, min, max] of [
      ['edge', 0, 100],
      ['meter', 0, 100],
      ['ai-api', 100, 200],
    ] as const) {
      a.hasResourceProperties('AWS::ECS::Service', {
        ServiceName: `autobridge-${name}`,
        DesiredCount: 1,
        DeploymentConfiguration: Match.objectLike({
          MinimumHealthyPercent: min,
          MaximumPercent: max,
        }),
      });
    }
  });
  test('ai-api · 게이트웨이 — AUTOBRIDGE_EDGE_URL · 내부 토큰 주입', () => {
    const container = (family: string) =>
      Object.values(
        a.findResources('AWS::ECS::TaskDefinition', { Properties: { Family: family } }),
      )[0].Properties.ContainerDefinitions[0];
    for (const f of ['autobridge-ai-api', 'autobridge-edge']) {
      const c = container(f);
      expect(c.Environment).toEqual(
        expect.arrayContaining([
          { Name: 'AUTOBRIDGE_EDGE_URL', Value: 'http://edge-gateway:8090' },
        ]),
      );
      expect(JSON.stringify(c.Secrets)).toMatch(
        /AUTOBRIDGE_INTERNAL_TOKEN.*AutoBridge-Bootstrap:ExportsOutputRefSecretinternaltoken/,
      );
    }
    expect(container('autobridge-edge').PortMappings).toMatchObject([
      { ContainerPort: 8090, Name: 'edge-gateway' },
    ]);
  });
  test('미터 작업의 AUTOBRIDGE_METER_DEVICES는 SSM 파라미터에서', () => {
    const def = Object.values(
      a.findResources('AWS::ECS::TaskDefinition', { Properties: { Family: 'autobridge-meter' } }),
    )[0].Properties.ContainerDefinitions[0];
    expect(JSON.stringify(def.Secrets)).toContain(`:parameter${RUNTIME_LISTS.meterDevices.name}`);
    expect(JSON.stringify(def.Environment)).not.toContain('AUTOBRIDGE_METER_DEVICES');
  });
  test('게이트웨이 · 미터 — 미터 주소는 환경 변수가 아니라 config Shadow, 포트는 미터만', () => {
    const env = (family: string) =>
      JSON.stringify(
        Object.values(
          a.findResources('AWS::ECS::TaskDefinition', { Properties: { Family: family } }),
        )[0].Properties.ContainerDefinitions[0].Environment,
      );
    expect(env('autobridge-edge')).not.toMatch(/AUTOBRIDGE_METER_(HOST|PORT)/);
    expect(env('autobridge-meter')).toContain('{"Name":"AUTOBRIDGE_METER_PORT","Value":"5020"}');
  });
  test('ai 공통 권한 — 음성 받아쓰기 작업은 끝나면 지움 (DeleteTranscriptionJob)', () => {
    const actions = statements(a, 'AiApiTaskTaskRole')
      .map(([act]) => act)
      .join();
    expect(actions).toContain('transcribe:DeleteTranscriptionJob');
  });
  test('ai 공통 권한 — Scan은 등록부만', () => {
    const scans = statements(a, 'AiApiTaskTaskRole').filter(([act]) =>
      act.split(',').includes('dynamodb:Scan'),
    );
    expect(scans).toHaveLength(1);
    expect(scans[0][1]).toContain('table/autobridge_registry');
    expect(scans[0][1]).not.toContain('autobridge_*');
  });
  test('edge 권한 — named Shadow config · command · twin · bySite Query · 프로파일 읽기', () => {
    const edge = statements(a, 'EdgeTaskTaskRole');
    const of = (action: string) =>
      edge
        .filter(([act]) => act === action)
        .map(([, r]) => r)
        .join();
    for (const s of ['config', 'command', 'twin']) {
      expect(of('iot:Subscribe')).toContain(
        `topicfilter/$aws/things/autobridge-*/shadow/name/${s}/*`,
      );
      expect(of('iot:Receive')).toContain(`topic/$aws/things/autobridge-*/shadow/name/${s}/*`);
    }
    expect(of('iot:Publish')).toContain('topic/autobridge/main/*');
    expect(of('iot:Connect')).toContain('client/autobridge-edge');
    expect(of('dynamodb:Query')).toContain('table/autobridge_devices/index/bySite');
    expect(of('s3:GetObject')).toContain('/profiles/*');
  });
  test('meter 권한 — twin 주제만', () => {
    const iotRes = statements(a, 'MeterTaskTaskRole')
      .filter(([act]) => act.startsWith('iot:'))
      .map(([, r]) => r)
      .join();
    expect(iotRes).toContain('client/autobridge-meter');
    expect(iotRes).not.toMatch(/shadow\/name\/(config|command)/);
  });
});
