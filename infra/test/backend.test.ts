import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { PUBLIC_URL, RUNTIME_LISTS } from '../lib/config/env';
import { BackendStack } from '../lib/stacks/backend';
import { BootstrapStack } from '../lib/stacks/bootstrap';
import { ComputeStack } from '../lib/stacks/compute';
import { NetworkStack } from '../lib/stacks/network';
import { built, env, statements } from './app';

const { backend, aiServices } = built;

describe('AutoBridge-Backend', () => {
  const b = Template.fromStack(backend);
  test('서비스 — 퍼블릭 IP · 회로 차단기 rollback · ALB 대상 · Service Connect', () => {
    b.hasResourceProperties('AWS::ECS::Service', {
      ServiceName: 'autobridge-backend',
      DeploymentConfiguration: Match.objectLike({
        DeploymentCircuitBreaker: { Enable: true, Rollback: true },
      }),
      NetworkConfiguration: {
        AwsvpcConfiguration: Match.objectLike({ AssignPublicIp: 'ENABLED' }),
      },
      LoadBalancers: [Match.objectLike({ ContainerPort: 8080 })],
      ServiceConnectConfiguration: { Enabled: true, Namespace: 'autobridge' },
    });
  });
  test('이미지 태그는 컨텍스트 tag:backend, 없으면 none', () => {
    const image = (t: Template) =>
      Object.values(
        t.findResources('AWS::ECS::TaskDefinition'),
      )[0].Properties.ContainerDefinitions[0].Image['Fn::Join'][1].slice(-1)[0];
    expect(image(b)).toBe('/autobridge-backend:none');
    const tagged = new cdk.App({ context: { 'tag:backend': 'abc123' } });
    const n2 = new NetworkStack(tagged, 'N', { env });
    expect(
      image(
        Template.fromStack(
          new BackendStack(tagged, 'B', {
            env,
            network: n2,
            iotEndpoint: 'x',
            secrets: new BootstrapStack(tagged, 'S', { env }).secrets,
            compute: new ComputeStack(tagged, 'C', { env, network: n2 }),
          }),
        ),
      ),
    ).toBe('/autobridge-backend:abc123');
  });
  test('환경 변수 · Secrets Manager 주입 (Bootstrap 비밀을 전체 ARN으로 — 스택 간 참조)', () => {
    const def = Object.values(b.findResources('AWS::ECS::TaskDefinition'))[0].Properties
      .ContainerDefinitions[0];
    const env = Object.fromEntries(
      def.Environment.map((e: { Name: string; Value: unknown }) => [e.Name, e.Value]),
    );
    expect(env).toMatchObject({
      AUTOBRIDGE_ENV: 'aws',
      AUTOBRIDGE_AUTH_MODE: 'google',
      AUTOBRIDGE_PUBLIC_URL: PUBLIC_URL,
      AUTOBRIDGE_AI_API_URL: 'http://ai-api:8000',
      AUTOBRIDGE_EDGE_URL: 'http://edge-gateway:8090',
      AUTOBRIDGE_TABLE_PREFIX: 'autobridge_',
      AUTOBRIDGE_SITE: 'main',
    });
    expect(env).not.toHaveProperty('AUTOBRIDGE_IOT_MODE');
    expect(env.SPRING_PROFILES_ACTIVE).toBe('aws');
    const secrets = Object.fromEntries(
      def.Secrets.map((e: { Name: string; ValueFrom: unknown }) => [e.Name, e.ValueFrom]),
    );
    // 이름(부분 ARN)이 아니라 Bootstrap 비밀 Ref의 Export — 이름이 "-" + 6글자로 끝나는 비밀(admin-emails · edge-secret)도
    // 찾힘
    const imported = (name: string) => ({
      'Fn::ImportValue': expect.stringMatching(
        new RegExp(`^AutoBridge-Bootstrap:ExportsOutputRefSecret${name.replace('-', '')}`),
      ),
    });
    for (const [k, n] of [
      ['AUTOBRIDGE_SESSION_KEY', 'session-key'],
      ['AUTOBRIDGE_ADMIN_EMAILS', 'admin-emails'],
      ['AUTOBRIDGE_EDGE_SECRET', 'edge-secret'],
      ['AUTOBRIDGE_INTERNAL_TOKEN', 'internal-token'],
    ]) {
      expect(secrets[k]).toEqual(imported(n));
    }
    for (const f of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']) {
      expect(secrets[f]).toEqual({ 'Fn::Join': ['', [imported('google-oauth'), `:${f}::`]] });
    }
    expect(JSON.stringify(def.Secrets)).not.toMatch(/secret:autobridge\//);
    b.resourceCountIs('AWS::SecretsManager::Secret', 0);
  });
  test('실행 역할 — GetSecretValue는 이 스택이 쓰는 비밀의 전체 ARN만 (와일드카드 없음)', () => {
    const read = (t: Template) =>
      statements(t, 'TaskExecutionRole')
        .filter(([a]) => a.includes('secretsmanager:GetSecretValue'))
        .map(([, r]) => r)
        .join(' ');
    const backendRead = read(b);
    for (const n of [
      'google-oauth',
      'session-key',
      'admin-emails',
      'edge-secret',
      'internal-token',
    ]) {
      expect(backendRead).toMatch(
        new RegExp(`AutoBridge-Bootstrap:ExportsOutputRefSecret${n.replace('-', '')}`),
      );
    }
    expect(backendRead).not.toContain('secret:autobridge');
    expect(backendRead).not.toContain('*');
    const aiRead = read(Template.fromStack(aiServices));
    expect(aiRead).toMatch(/AutoBridge-Bootstrap:ExportsOutputRefSecretinternaltoken/);
    expect(aiRead).not.toContain('secret:autobridge');
  });
  test('운영 목록(가상 미터 · 로그인 허용 이메일 · 도메인)은 SSM 파라미터에서', () => {
    const def = Object.values(b.findResources('AWS::ECS::TaskDefinition'))[0].Properties
      .ContainerDefinitions[0];
    const secrets = JSON.stringify(def.Secrets);
    for (const p of Object.values(RUNTIME_LISTS)) {
      expect(secrets).toContain(`"Name":"${p.env}"`);
      expect(secrets).toContain(`:parameter${p.name}`);
    }
    expect(def.StopTimeout).toBe(40);
  });
  test('작업 역할 — 쓰는 동작만: Scan은 registry · devices, ListBucket은 나열 접두사 조건, SNS · StopExecution · Batch 없음', () => {
    const st = statements(b, 'BackendTaskTaskRole');
    const actions = st.map(([a]) => a).join();
    expect(actions).not.toMatch(/sns:|states:StopExecution|dynamodb:Batch|ConditionCheck/);
    expect(
      st
        .filter(([a]) => a === 'dynamodb:Scan')
        .map(([, r]) => r)
        .join(),
    ).toMatch(/autobridge_registry.*autobridge_devices/);
    const list = Object.values(b.findResources('AWS::IAM::Policy'))
      .flatMap((p) => p.Properties.PolicyDocument.Statement)
      .find((x: { Action: unknown }) => x.Action === 's3:ListBucket');
    expect(list.Condition).toEqual({
      StringLike: { 's3:prefix': ['uploads/*', 'pages/*', 'profiles/*', 'jobs/*'] },
    });
  });
});
