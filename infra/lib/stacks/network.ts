import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import { NagSuppressions } from 'cdk-nag';
import { Construct } from 'constructs';

/** 서울 리전 CloudFront 원본 쪽 관리형 접두사 목록 (com.amazonaws.global.cloudfront.origin-facing) — lookup 없이 합성 */
export const CLOUDFRONT_PREFIX_LIST = 'pl-22a6434b';
/** 게이트웨이가 장치 식별로 접속하는 Modbus TCP 포트 */
export const MODBUS_PORTS = [502, 5020];
/** AZ 고정 — 계정이 있을 때(CDK_DEFAULT_ACCOUNT) CDK가 AZ를 조회(lookup)하지 않게 */
const AZS = ['ap-northeast-2a', 'ap-northeast-2c'];

/**
 * AutoBridge-Network — 퍼블릭 서브넷 2개 · NAT 없음 · 게이트웨이 엔드포인트(S3 · DynamoDB) · 보안 그룹 5개
 * (docs/infra/resources.md "네트워크")
 */
export class NetworkStack extends cdk.Stack {
  readonly vpc: ec2.Vpc;
  readonly sg: Record<'alb' | 'backend' | 'aiApi' | 'edge' | 'meter', ec2.SecurityGroup>;

  override get availabilityZones(): string[] {
    return AZS;
  }

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);
    this.vpc = new ec2.Vpc(this, 'Vpc', {
      vpcName: 'autobridge',
      availabilityZones: AZS,
      natGateways: 0,
      subnetConfiguration: [{ name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 }],
      gatewayEndpoints: {
        S3: { service: ec2.GatewayVpcEndpointAwsService.S3 },
        DynamoDB: { service: ec2.GatewayVpcEndpointAwsService.DYNAMODB },
      },
    });

    // 논리 이름 sg-* → 실제 GroupName autobridge-* (EC2가 sg- 로 시작하는 이름을 거부)
    const sg = (name: string) =>
      new ec2.SecurityGroup(this, name, {
        vpc: this.vpc,
        securityGroupName: `autobridge-${name.replace(/^sg-/, '')}`,
        description: `AutoBridge ${name}`,
        allowAllOutbound: false,
      });
    this.sg = {
      alb: sg('sg-alb'),
      backend: sg('sg-backend'),
      aiApi: sg('sg-ai-api'),
      edge: sg('sg-edge'),
      meter: sg('sg-meter'),
    };
    const { alb, backend, aiApi, edge, meter } = this.sg;
    const https = ec2.Port.tcp(443);
    // 규칙 설명은 ASCII만 — EC2가 a-zA-Z0-9. _-:/()#,@[]+=&;{}!$* 밖의 글자(한글 · 화살표)를 거부
    alb.addIngressRule(
      ec2.Peer.prefixList(CLOUDFRONT_PREFIX_LIST),
      ec2.Port.tcp(80),
      'CloudFront only',
    ); // CloudFront만
    alb.connections.allowTo(backend, ec2.Port.tcp(8080), 'ALB to backend');
    backend.connections.allowTo(aiApi, ec2.Port.tcp(8000), 'backend to ai-api (Service Connect)');
    aiApi.connections.allowTo(edge, ec2.Port.tcp(8090), 'ai-api to gateway HTTP (I5 /identify)'); // ai-api → 게이트웨이 장치 식별
    edge.connections.allowTo(meter, ec2.Port.tcp(5020), 'edge to meter Modbus');
    for (const g of [backend, aiApi, edge, meter])
      g.addEgressRule(ec2.Peer.anyIpv4(), https, 'AWS API and ECR'); // AWS API · ECR 이미지
    // 게이트웨이 장치 식별(I5 /identify)은 VPC 안 설비의 Modbus 포트만 (ai AUTOBRIDGE_IDENTIFY_PORTS 기본값과 같게)
    for (const port of MODBUS_PORTS)
      edge.addEgressRule(
        ec2.Peer.ipv4(this.vpc.vpcCidrBlock),
        ec2.Port.tcp(port),
        `Modbus identify in VPC ${port}`,
      );

    NagSuppressions.addResourceSuppressions(this.vpc, [
      {
        id: 'AwsSolutions-VPC7',
        reason: '흐름 로그 비용 대신 서비스 로그 · ALB 403으로 확인',
      },
    ]);
  }
}
