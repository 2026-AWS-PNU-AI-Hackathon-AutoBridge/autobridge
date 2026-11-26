import { Match, Template } from 'aws-cdk-lib/assertions';
import { PUBLIC_URL } from '../lib/config/env';
import { CADDY, CADDYFILE } from '../lib/stacks/edge';
import { built } from './app';

const { edge } = built;

describe('AutoBridge-Edge', () => {
  const e = Template.fromStack(edge);
  const userData = () =>
    JSON.stringify(Object.values(e.findResources('AWS::EC2::Instance'))[0].Properties.UserData);
  test('EC2 t4g.nano · Amazon Linux 2023 arm64(띄울 때 고름) · IMDSv2 · 디스크 암호화 · 사용자 데이터가 바뀌면 교체', () => {
    e.resourceCountIs('AWS::EC2::Instance', 1);
    e.hasResourceProperties('AWS::EC2::Instance', {
      InstanceType: 't4g.nano',
      ImageId: 'resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64',
      BlockDeviceMappings: [Match.objectLike({ Ebs: Match.objectLike({ Encrypted: true }) })],
    });
    e.hasResourceProperties('AWS::EC2::LaunchTemplate', {
      LaunchTemplateData: { MetadataOptions: { HttpTokens: 'required' } },
    });
    const id = Object.keys(e.findResources('AWS::EC2::Instance'))[0];
    expect(id).toMatch(/^EntryInstance[0-9A-F]{8}[0-9a-f]{16}$/); // userDataCausesReplacement — 논리 ID에 사용자 데이터 해시
  });
  test('Elastic IP는 새로 만들지 않고 Bootstrap 것을 연결', () => {
    e.resourceCountIs('AWS::EC2::EIP', 0);
    e.hasResourceProperties('AWS::EC2::EIPAssociation', {
      AllocationId: {
        'Fn::ImportValue': Match.stringLikeRegexp('^AutoBridge-Bootstrap:.*EdgeEipAllocationId'),
      },
    });
  });
  test('보안 그룹 — 인바운드 80 · 443만(SSH 없음), 아웃바운드 443만', () => {
    e.hasResourceProperties('AWS::EC2::SecurityGroup', {
      GroupName: 'autobridge-entry',
      SecurityGroupIngress: [80, 443].map((p) =>
        Match.objectLike({ CidrIp: '0.0.0.0/0', FromPort: p, ToPort: p }),
      ),
      SecurityGroupEgress: [Match.objectLike({ CidrIp: '0.0.0.0/0', FromPort: 443, ToPort: 443 })],
    });
    e.resourceCountIs('AWS::EC2::SecurityGroupIngress', 0);
  });
  test('인스턴스 역할 — SSM 관리 + autobridge/edge-secret 읽기만', () => {
    e.hasResourceProperties('AWS::IAM::Role', {
      ManagedPolicyArns: [
        {
          'Fn::Join': [
            '',
            ['arn:', { Ref: 'AWS::Partition' }, ':iam::aws:policy/AmazonSSMManagedInstanceCore'],
          ],
        },
      ],
    });
    const statements = Object.values(e.findResources('AWS::IAM::Policy')).flatMap(
      (p) => p.Properties.PolicyDocument.Statement,
    );
    expect(statements).toEqual([
      expect.objectContaining({
        Action: 'secretsmanager:GetSecretValue',
        Resource: {
          'Fn::Join': [
            '',
            [
              'arn:',
              { Ref: 'AWS::Partition' },
              ':secretsmanager:ap-northeast-2:',
              { Ref: 'AWS::AccountId' },
              ':secret:autobridge/edge-secret-??????',
            ],
          ],
        },
      }),
    ]);
  });
  test('자동 복구 — 시스템 상태 확인 실패면 EC2 recover', () => {
    e.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'StatusCheckFailed_System',
      Namespace: 'AWS/EC2',
      AlarmActions: [
        {
          'Fn::Join': [
            '',
            ['arn:', { Ref: 'AWS::Partition' }, ':automate:ap-northeast-2:ec2:recover'],
          ],
        },
      ],
    });
  });
  test('Caddyfile — 화면 주소 · CloudFront로 프록시(Host도) · X-Client-IP 덮어쓰기 · X-Edge-Secret', () => {
    expect(CADDYFILE.split('\n')).toContain(`${new URL(PUBLIC_URL).host} {`);
    expect(CADDYFILE).toContain('reverse_proxy https://{$CF_DOMAIN}');
    expect(CADDYFILE).toContain('header_up Host {$CF_DOMAIN}');
    expect(CADDYFILE).toContain('header_up X-Client-IP {remote_host}');
    expect(CADDYFILE).toContain('header_up X-Edge-Secret {$EDGE_SECRET}');
  });
  test('사용자 데이터 — Caddy 버전 · 해시 고정, Caddyfile 그대로, CloudFront 주소는 Web 스택 출력, 비밀 값은 넣지 않음', () => {
    const u = userData();
    expect(u).toContain(`caddy_${CADDY.version}_linux_arm64.tar.gz`);
    expect(u).toContain(`${CADDY.sha256}  /tmp/caddy.tgz`);
    expect(u).toContain(JSON.stringify(CADDYFILE.trimEnd()).slice(1, -1));
    expect(u).toMatch(/Fn::ImportValue[^}]*AutoBridge-Web:[^}]*DomainName/);
    expect(u).toContain('--secret-id autobridge/edge-secret');
    expect(u).not.toContain('resolve:secretsmanager');
  });
});
