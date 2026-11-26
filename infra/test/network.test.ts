import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { NetworkStack } from '../lib/stacks/network';
import { built } from './app';

const { network } = built;

describe('AutoBridge-Network', () => {
  const n = Template.fromStack(network);
  test('퍼블릭 서브넷 2개 · NAT 없음 · 게이트웨이 엔드포인트 S3 · DynamoDB만', () => {
    n.resourceCountIs('AWS::EC2::Subnet', 2);
    n.resourceCountIs('AWS::EC2::NatGateway', 0);
    n.resourceCountIs('AWS::EC2::VPCEndpoint', 2);
    n.allResourcesProperties('AWS::EC2::VPCEndpoint', { VpcEndpointType: 'Gateway' });
  });
  test('보안 그룹 5개 — 모두 아웃바운드를 막고 표대로만 열기', () => {
    n.resourceCountIs('AWS::EC2::SecurityGroup', 5);
    n.allResourcesProperties('AWS::EC2::SecurityGroup', { SecurityGroupIngress: Match.absent() });
    // EC2는 sg- 로 시작하는 GroupName을 거부 — 실제 이름은 autobridge-*
    const groupNames = Object.values(n.findResources('AWS::EC2::SecurityGroup'))
      .map((r) => r.Properties.GroupName)
      .sort();
    expect(groupNames).toEqual([
      'autobridge-ai-api',
      'autobridge-alb',
      'autobridge-backend',
      'autobridge-edge',
      'autobridge-meter',
    ]);
    groupNames.forEach((g) => expect(g).not.toMatch(/^sg-/));
    const ingress = n.findResources('AWS::EC2::SecurityGroupIngress');
    expect(
      Object.values(ingress)
        .map((r) => r.Properties.FromPort)
        .sort(),
    ).toEqual([5020, 80, 8000, 8080, 8090]);
    n.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
      SourcePrefixListId: 'pl-22a6434b',
      FromPort: 80,
      ToPort: 80,
    });
  });
  test('게이트웨이 장치 식별 — VPC 안 Modbus 포트(502 · 5020)로만 나감', () => {
    const edgeSg = Object.values(
      n.findResources('AWS::EC2::SecurityGroup', { Properties: { GroupName: 'autobridge-edge' } }),
    )[0];
    const toVpc = (
      edgeSg.Properties.SecurityGroupEgress as { CidrIp?: unknown; FromPort: number }[]
    )
      .filter((e) => typeof e.CidrIp === 'object')
      .map((e) => e.FromPort)
      .sort((x, y) => x - y);
    expect(toVpc).toEqual([502, 5020]);
  });
  test('계정이 있어도(배포 CI) AZ 조회 없이 합성', () => {
    const withAccount = new cdk.App();
    new NetworkStack(withAccount, 'N', {
      env: { account: '111111111111', region: 'ap-northeast-2' },
    });
    expect(withAccount.synth().manifest.missing).toBeUndefined();
  });
});
