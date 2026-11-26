import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import {
  AI_STACKS,
  BootstrapStack,
  DEPLOY_ENVIRONMENTS,
  GITHUB_ORG,
  GITHUB_ORG_ID,
  GITHUB_REPO,
  SERVICES,
} from '../lib/stacks/bootstrap';
import { built, env, statements } from './app';

const t = Template.fromStack(built.bootstrap);

describe('AutoBridge-Bootstrap', () => {
  test('ECR 6개 — 태그 변경 불가 · 20개 보관 · 푸시 스캔', () => {
    t.resourceCountIs('AWS::ECR::Repository', 6);
    for (const s of SERVICES) {
      t.hasResourceProperties('AWS::ECR::Repository', {
        RepositoryName: `autobridge-${s}`,
        ImageTagMutability: 'IMMUTABLE',
        ImageScanningConfiguration: { ScanOnPush: true },
        EmptyOnDelete: true,
        LifecyclePolicy: { LifecyclePolicyText: Match.stringLikeRegexp('"countNumber":20') },
      });
    }
  });
  test('OIDC 공급자 — 기본은 새로 만들고, importGithubOidc=true면 이미 있는 공급자를 가져옴', () => {
    t.resourceCountIs('AWS::IAM::OIDCProvider', 1);
    t.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Principal: { Federated: { Ref: Match.stringLikeRegexp('GitHubOidc') } },
          }),
        ],
      },
    });
    const imported = Template.fromStack(
      new BootstrapStack(
        new cdk.App({ context: { 'autobridge:importGithubOidc': true } }),
        'AutoBridge-Bootstrap',
        { env: { region: 'ap-northeast-2' } },
      ),
    );
    imported.resourceCountIs('AWS::IAM::OIDCProvider', 0);
    imported.resourceCountIs('AWS::IAM::Role', 6);
    imported.allResourcesProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Principal: {
              Federated: {
                'Fn::Join': [
                  '',
                  [
                    'arn:',
                    { Ref: 'AWS::Partition' },
                    ':iam::',
                    { Ref: 'AWS::AccountId' },
                    ':oidc-provider/token.actions.githubusercontent.com',
                  ],
                ],
              },
            },
          }),
        ],
      },
    });
  });
  const trust = (tpl: Template, name: string) =>
    Object.values(tpl.findResources('AWS::IAM::Role', { Properties: { RoleName: name } }))[0]
      .Properties.AssumeRolePolicyDocument.Statement[0].Condition.StringEquals;
  test('배포 역할 4개는 자기 GitHub 환경(aws-<부분>)의 토큰만, PR 역할 2개는 pull_request만 믿음', () => {
    t.resourceCountIs('AWS::IAM::Role', 6);
    for (const [part, environment] of Object.entries(DEPLOY_ENVIRONMENTS)) {
      expect(trust(t, `autobridge-deploy-${part}`)).toEqual({
        'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
        'token.actions.githubusercontent.com:sub': [
          `repo:${GITHUB_ORG}/${GITHUB_REPO}:environment:${environment}`,
        ],
      });
    }
    for (const name of ['autobridge-ci-eval', 'autobridge-ci-plan']) {
      expect(trust(t, name)['token.actions.githubusercontent.com:sub']).toEqual([
        `repo:${GITHUB_ORG}/${GITHUB_REPO}:pull_request`,
      ]);
    }
    expect(JSON.stringify(t.toJSON())).not.toMatch(/autobridge-(ai|backend|frontend|infra)[:@]/); // 예전 레포 신뢰 없음
  });
  test('레포 ID(컨텍스트 autobridge:githubRepoId)를 주면 immutable subject 형식도 믿음', () => {
    const withId = Template.fromStack(
      new BootstrapStack(new cdk.App({ context: { 'autobridge:githubRepoId': '42' } }), 'B', {
        env,
      }),
    );
    expect(
      trust(withId, 'autobridge-deploy-infra')['token.actions.githubusercontent.com:sub'],
    ).toEqual([
      `repo:${GITHUB_ORG}/${GITHUB_REPO}:environment:aws-infra`,
      `repo:${GITHUB_ORG}@${GITHUB_ORG_ID}/${GITHUB_REPO}@42:environment:aws-infra`,
    ]);
    expect(
      () =>
        new BootstrapStack(new cdk.App({ context: { 'autobridge:githubRepoId': 'x1' } }), 'B2', {
          env,
        }),
    ).toThrow(/숫자/);
  });
  test('eval 역할은 Bedrock 호출 + eval/manuals/ 읽기만', () => {
    const policies = t.findResources('AWS::IAM::Policy', {
      Properties: { Roles: [{ Ref: Match.stringLikeRegexp('autobridgecieval') }] },
    });
    const actions = Object.values(policies).flatMap((p) =>
      p.Properties.PolicyDocument.Statement.flatMap((s: { Action: string | string[] }) => s.Action),
    );
    expect(actions.sort()).toEqual([
      'bedrock:InvokeModel',
      'bedrock:InvokeModelWithResponseStream',
      's3:GetObject',
    ]);
    const s3 = Object.values(policies)
      .flatMap((p) => p.Properties.PolicyDocument.Statement)
      .filter((st: { Action: string | string[] }) => st.Action === 's3:GetObject');
    expect(JSON.stringify(s3.map((st: { Resource: unknown }) => st.Resource))).toMatch(
      /^\[\{"Fn::Join":\["",\["arn:",\{"Ref":"AWS::Partition"\},":s3:::autobridge-aws-",\{"Ref":"AWS::AccountId"\},"\/eval\/manuals\/\*"\]\]\}\]$/,
    );
  });
  test('ai 배포 역할 — DescribeStacks는 ai CI가 배포하는 스택 3개만 (배포 전 스택 확인 · 그 뒤 cdk deploy · 스모크 · 롤백)', () => {
    const describe = statements(t, 'autobridgedeployai').filter(([a]) =>
      a.split(',').includes('cloudformation:DescribeStacks'),
    );
    expect(describe).toHaveLength(1);
    const [, resources] = describe[0];
    for (const s of AI_STACKS) expect(resources).toContain(`:stack/${s}/*`);
    expect(resources).not.toContain('AutoBridge-*');
    expect(AI_STACKS).toEqual(['AutoBridge-AiServices', 'AutoBridge-Pipeline', 'AutoBridge-Agent']);
  });
  test('배포 역할 — 롤백용 지금 태그는 GetParameters로 한 번에 읽음 (ai · backend prepare)', () => {
    for (const role of ['autobridgedeployai', 'autobridgedeploybackend']) {
      const read = statements(t, role).find(([a]) => a.includes('ssm:GetParameters'));
      expect(read?.[1]).toContain('parameter/autobridge/*/image-tag');
    }
  });
  test('비밀 7개 — 무작위 생성 4 · 값 없는 껍데기 3', () => {
    t.resourceCountIs('AWS::SecretsManager::Secret', 7);
    const secret = (n: string, generated: boolean) =>
      t.hasResourceProperties('AWS::SecretsManager::Secret', {
        Name: `autobridge/${n}`,
        SecretString: Match.absent(),
        GenerateSecretString: generated
          ? Match.objectLike({ ExcludePunctuation: true })
          : Match.absent(),
      });
    ['edge-secret', 'origin-verify', 'internal-token', 'session-key'].forEach((n) =>
      secret(n, true),
    );
    ['google-oauth', 'admin-emails', 'duckdns-token'].forEach((n) => secret(n, false));
  });
  test('입구용 Elastic IP는 스택을 지워도 남고 EdgeIp로 출력', () => {
    t.hasResource('AWS::EC2::EIP', { DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain' });
    t.hasOutput('EdgeIp', {
      Value: { 'Fn::GetAtt': [Match.anyValue(), 'PublicIp'] },
      Description: Match.stringLikeRegexp('^[\\x20-\\x7e]+$'),
    });
    const roles = [
      'FrontendDeploy',
      'BackendDeploy',
      'AiDeploy',
      'InfraDeploy',
      'AiEval',
      'InfraPlan',
    ];
    roles.forEach((o) => t.hasOutput(`${o}RoleArn`, {}));
  });
});
