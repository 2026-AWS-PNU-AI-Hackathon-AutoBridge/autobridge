import * as fs from 'node:fs';
import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
import { NagSuppressions } from 'cdk-nag';
import { Construct } from 'constructs';
import { PUBLIC_URL } from '../config/env';
import type { NetworkStack } from './network';

/** 인스턴스에 넣는 Caddy 설정 원본 (docs/infra/resources.md "입구 · 도메인") */
export const CADDYFILE = fs.readFileSync(path.join(__dirname, '../../edge/Caddyfile'), 'utf8');
/** Caddy 버전 고정 — GitHub 릴리스 caddy_<버전>_linux_arm64.tar.gz의 sha256 (릴리스 자산 digest) */
export const CADDY = {
  version: '2.11.9',
  sha256: '5e377cff994fc9362a6fcf695c53f226cfca3a3ef85bd3a3687cf252d6310165',
};
/** Amazon Linux 2023 arm64 최신 AMI — 배포 때가 아니라 인스턴스를 띄울 때 고름(resolve:ssm), 새 AMI가 나와도 교체되지 않음 */
const AMI_PARAMETER = '/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64';

export interface EdgeStackProps extends cdk.StackProps {
  readonly network: NetworkStack;
  /** Bootstrap 스택의 입구용 Elastic IP — 연결만 함 */
  readonly edgeIp: ec2.CfnEIP;
  /** Web 스택 CloudFront 배포 주소(xxx.cloudfront.net) — Caddy가 보낼 곳 · Host */
  readonly cfDomain: string;
}

/**
 * AutoBridge-Edge — 도메인 입구: EC2 t4g.nano · Caddy(HTTPS, Let's Encrypt) → CloudFront
 * (docs/infra/resources.md "입구 · 도메인")
 * 사용자 데이터가 바뀌면 인스턴스를 새로 만들고(userDataCausesReplacement) 인증서도 새로 발급함 — 주간 발급 한도 주의
 */
export class EdgeStack extends cdk.Stack {
  readonly instance: ec2.Instance;

  constructor(scope: Construct, id: string, props: EdgeStackProps) {
    super(scope, id, props);
    const host = new URL(PUBLIC_URL).host;
    const secretArn = `arn:${this.partition}:secretsmanager:${this.region}:${this.account}:secret:autobridge/edge-secret-??????`;

    // 80(HTTP-01 · https로 보냄) · 443만 열고 SSH는 닫음 — 접속은 SSM Session Manager
    // GroupName은 Network 스택의 autobridge-edge(게이트웨이 작업)와 겹치지 않게 autobridge-entry
    const sg = new ec2.SecurityGroup(this, 'sg-entry', {
      vpc: props.network.vpc,
      securityGroupName: 'autobridge-entry',
      description: 'AutoBridge entry proxy (Caddy)',
      allowAllOutbound: false,
    });
    sg.addIngressRule(
      ec2.Peer.anyIpv4(),
      ec2.Port.tcp(80),
      'HTTP-01 challenge and redirect to HTTPS',
    );
    sg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), 'HTTPS');
    sg.addEgressRule(
      ec2.Peer.anyIpv4(),
      ec2.Port.tcp(443),
      'CloudFront, AWS API, ACME, Caddy download',
    );

    // 인스턴스 역할 — SSM 관리 + autobridge/edge-secret 읽기만
    const role = new iam.Role(this, 'Role', {
      assumedBy: new iam.ServicePrincipal('ec2.amazonaws.com'),
      description: 'AutoBridge entry instance - SSM and edge-secret read',
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName('AmazonSSMManagedInstanceCore')],
    });
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ['secretsmanager:GetSecretValue'],
        resources: [secretArn],
      }),
    );

    // 사용자 데이터 — Caddy 설치(버전 · 해시 고정) · Caddyfile · 서비스. 입구 비밀은 서비스가 시작할 때마다 읽고 디스크에 두지 않음
    const userData = ec2.UserData.forLinux();
    userData.addCommands(
      'set -euo pipefail',
      'command -v tar || dnf install -y tar',
      `curl -fsSL -o /tmp/caddy.tgz https://github.com/caddyserver/caddy/releases/download/v${CADDY.version}/caddy_${CADDY.version}_linux_arm64.tar.gz`,
      `echo "${CADDY.sha256}  /tmp/caddy.tgz" | sha256sum -c -`,
      'tar -xzf /tmp/caddy.tgz -C /usr/local/bin caddy && rm /tmp/caddy.tgz',
      'id caddy || useradd --system --home-dir /var/lib/caddy --create-home --shell /sbin/nologin caddy',
      'mkdir -p /etc/caddy',
      `cat > /etc/caddy/Caddyfile <<'CADDYFILE'\n${CADDYFILE.trimEnd()}\nCADDYFILE`,
      `echo "CF_DOMAIN=${props.cfDomain}" > /etc/caddy/env`,
      `cat > /usr/local/bin/caddy-run <<'EOF'
#!/bin/bash
set -euo pipefail
EDGE_SECRET="$(aws secretsmanager get-secret-value --region ${this.region} --secret-id autobridge/edge-secret --query SecretString --output text)"
export EDGE_SECRET
exec /usr/local/bin/caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
EOF`,
      'chmod 755 /usr/local/bin/caddy-run',
      `cat > /etc/systemd/system/caddy.service <<'EOF'
[Unit]
Description=Caddy entry proxy
After=network-online.target
Wants=network-online.target

[Service]
Type=notify
User=caddy
Group=caddy
Environment=HOME=/var/lib/caddy
EnvironmentFile=/etc/caddy/env
ExecStart=/usr/local/bin/caddy-run
Restart=on-failure
RestartSec=10
TimeoutStopSec=5s
LimitNOFILE=1048576
PrivateTmp=true
ProtectSystem=full
AmbientCapabilities=CAP_NET_ADMIN CAP_NET_BIND_SERVICE

[Install]
WantedBy=multi-user.target
EOF`,
      // 첫 발급 실패를 줄이려고 도메인이 이 인스턴스의 공인 IP(Elastic IP 연결 뒤)를 가리킬 때까지 최대 5분 기다림
      'T="$(curl -sX PUT http://169.254.169.254/latest/api/token -H "X-aws-ec2-metadata-token-ttl-seconds: 600")"',
      `for _ in $(seq 1 60); do ip="$(curl -s -H "X-aws-ec2-metadata-token: $T" http://169.254.169.254/latest/meta-data/public-ipv4 || true)"; ` +
        `[ -n "$ip" ] && getent hosts ${host} | grep -qw "$ip" && break; sleep 5; done`,
      'systemctl daemon-reload && systemctl enable --now caddy',
    );

    this.instance = new ec2.Instance(this, 'EntryInstance', {
      // 시작 템플릿 이름도 EntryInstanceLaunchTemplate (계정에서 겹치지 않게)
      instanceName: 'autobridge-entry',
      vpc: props.network.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.NANO),
      machineImage: ec2.MachineImage.resolveSsmParameterAtLaunch(AMI_PARAMETER, {
        os: ec2.OperatingSystemType.LINUX,
      }),
      securityGroup: sg,
      role,
      userData,
      userDataCausesReplacement: true,
      requireImdsv2: true,
      blockDevices: [
        {
          deviceName: '/dev/xvda',
          volume: ec2.BlockDeviceVolume.ebs(8, {
            encrypted: true,
            volumeType: ec2.EbsDeviceVolumeType.GP3,
          }),
        },
      ],
    });
    // resolve:ssm: 형식은 EC2가 띄울 때 푸는 정상 값인데 CloudFormation 형식 검사가 AMI ID 형식이 아니라고 경고함 (cfn-lint
    // #4826)
    cdk.Validations.of(this.instance).acknowledge({
      id: 'CloudFormation-Validate::E1152',
      reason: 'resolve:ssm: ImageId is resolved by EC2 at launch',
    });
    new ec2.CfnEIPAssociation(this, 'EipAssociation', {
      allocationId: props.edgeIp.attrAllocationId,
      instanceId: this.instance.instanceId,
    });

    // 자동 복구 — 시스템 상태 확인 2분 연속 실패면 같은 인스턴스(같은 Elastic IP · 디스크 · 인증서)로 복구
    new cloudwatch.Alarm(this, 'Recover', {
      alarmName: 'autobridge-entry-recover',
      alarmDescription: 'Recover the entry instance when the system status check fails',
      metric: new cloudwatch.Metric({
        namespace: 'AWS/EC2',
        metricName: 'StatusCheckFailed_System',
        dimensionsMap: { InstanceId: this.instance.instanceId },
        statistic: 'Maximum',
        period: cdk.Duration.minutes(1),
      }),
      threshold: 1,
      evaluationPeriods: 2,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    }).addAlarmAction(new cwActions.Ec2Action(cwActions.Ec2InstanceAction.RECOVER));

    new cdk.CfnOutput(this, 'EdgeInstanceId', {
      value: this.instance.instanceId,
      description: 'SSM Session Manager target',
    });

    NagSuppressions.addResourceSuppressions(sg, [
      { id: 'AwsSolutions-EC23', reason: '공개 입구 — 80 · 443은 누구나 접속해야 함' },
    ]);
    NagSuppressions.addResourceSuppressions(role, [
      {
        id: 'AwsSolutions-IAM4',
        reason: 'SSM 관리형 정책(AmazonSSMManagedInstanceCore) — Session Manager 접속용',
      },
    ]);
    NagSuppressions.addResourceSuppressions(this.instance, [
      {
        id: 'AwsSolutions-EC28',
        reason:
          '상세 모니터링(1분) 대신 기본 지표 · 상태 확인 경보 — 프록시 하나라 5분 지표로 충분',
      },
      {
        id: 'AwsSolutions-EC29',
        reason: '인스턴스는 다시 만들어도 됨(주소는 Bootstrap Elastic IP) — 종료 보호 · ASG 없음',
      },
    ]);
  }
}
