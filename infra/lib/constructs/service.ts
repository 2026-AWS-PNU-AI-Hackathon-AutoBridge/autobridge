import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import { NagSuppressions } from 'cdk-nag';
import { Construct } from 'constructs';
import { SITE } from '../config/env';
import type { SecretName, Service } from '../stacks/bootstrap';

/** 앱 스택의 이미지 태그 — cdk 컨텍스트 tag:<서비스> (scripts/image-tags.sh), 없으면 none으로 합성만 */
export const imageTag = (scope: Construct, service: Service): string =>
  scope.node.tryGetContext(`tag:${service}`) ?? 'none';

/**
 * Bootstrap 스택의 비밀 — 이름이 아니라 Bootstrap의 Secret 객체로 넘겨 받음 (스택 간 참조 = 전체 ARN).
 * 이름(fromSecretNameV2)으로 찾으면 ValueFrom이 부분 ARN인데, 이름이 "-" + 6글자로 끝나는 비밀(admin-emails ·
 * edge-secret)은
 * Secrets Manager가 부분 ARN을 접미사로 오해해 찾지 못함 (작업 시작 때 GetSecretValue 실패)
 */
export type BootstrapSecrets = Readonly<Record<SecretName, secretsmanager.ISecret>>;

/** Bootstrap 스택의 ECR 저장소 autobridge-<서비스> */
export const repository = (scope: Construct, service: Service) =>
  ecr.Repository.fromRepositoryName(scope, `Repo-${service}`, `autobridge-${service}`);

/** 로그 그룹 — 한 달 보존 · 스택과 함께 지움 */
export const logGroup = (scope: Construct, name: string) =>
  new logs.LogGroup(scope, `Logs-${name}`, {
    logGroupName: `/autobridge/${name}`,
    retention: logs.RetentionDays.ONE_MONTH,
    removalPolicy: cdk.RemovalPolicy.DESTROY,
  });

export interface AppServiceProps {
  readonly cluster: ecs.ICluster;
  readonly image: Service;
  /** ECS 서비스 · 작업 정의 이름 (autobridge-<name>) */
  readonly name: string;
  readonly securityGroup: ec2.ISecurityGroup;
  readonly cpu: number;
  readonly memoryLimitMiB: number;
  readonly environment: Record<string, string>;
  readonly secrets?: Record<string, ecs.Secret>;
  /** 컨테이너 포트 — serviceConnectName이 있으면 Service Connect 서버(그 이름 · 포트로 찾음), 없으면 클라이언트만 */
  readonly port?: number;
  readonly serviceConnectName?: string;
  readonly healthCheck?: ecs.HealthCheck;
  readonly healthCheckGracePeriod?: cdk.Duration;
  /** SIGTERM 뒤 SIGKILL까지 (기본 30초) */
  readonly stopTimeout?: cdk.Duration;
  /** 배포 비율 — 기본 100/200(새 작업이 뜬 뒤 옛 작업을 내림). 같은 MQTT client ID를 쓰는 서비스는 0/100 */
  readonly minHealthyPercent?: number;
  readonly maxHealthyPercent?: number;
}

/**
 * Fargate 서비스 하나 — 퍼블릭 IP(NAT 없음) · 배포 회로 차단기(rollback) · Service Connect · 로그 한 달
 */
export class AppService extends Construct {
  readonly service: ecs.FargateService;
  readonly taskRole: cdk.aws_iam.IRole;
  readonly container: ecs.ContainerDefinition;

  constructor(scope: Construct, id: string, props: AppServiceProps) {
    super(scope, id);
    const task = new ecs.FargateTaskDefinition(this, 'Task', {
      family: `autobridge-${props.name}`,
      cpu: props.cpu,
      memoryLimitMiB: props.memoryLimitMiB,
      runtimePlatform: {
        cpuArchitecture: ecs.CpuArchitecture.X86_64,
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
      },
    });
    const portName = props.serviceConnectName ?? 'app';
    this.container = task.addContainer('app', {
      containerName: props.name,
      image: ecs.ContainerImage.fromEcrRepository(
        repository(this, props.image),
        imageTag(this, props.image),
      ),
      environment: {
        AUTOBRIDGE_ENV: 'aws',
        AWS_REGION: cdk.Stack.of(this).region,
        AUTOBRIDGE_SITE: SITE,
        ...props.environment,
      },
      secrets: props.secrets,
      portMappings: props.port ? [{ containerPort: props.port, name: portName }] : undefined,
      logging: ecs.LogDrivers.awsLogs({
        streamPrefix: props.name,
        logGroup: logGroup(this, props.name),
      }),
      healthCheck: props.healthCheck,
      stopTimeout: props.stopTimeout,
    });
    this.service = new ecs.FargateService(this, 'Service', {
      serviceName: `autobridge-${props.name}`,
      cluster: props.cluster,
      taskDefinition: task,
      desiredCount: 1,
      assignPublicIp: true, // NAT가 없어 이 값이 없으면 ECR 이미지를 받지 못함
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroups: [props.securityGroup],
      circuitBreaker: { enable: true, rollback: true },
      minHealthyPercent: props.minHealthyPercent ?? 100,
      maxHealthyPercent: props.maxHealthyPercent ?? 200,
      healthCheckGracePeriod: props.healthCheckGracePeriod,
      serviceConnectConfiguration: {
        services:
          props.serviceConnectName && props.port
            ? [{ portMappingName: portName, dnsName: props.serviceConnectName, port: props.port }]
            : undefined,
      },
    });
    this.taskRole = task.taskRole;

    NagSuppressions.addResourceSuppressions(
      task,
      [
        {
          id: 'AwsSolutions-ECS2',
          reason: '비밀이 아닌 설정만 환경 변수, 비밀은 Secrets Manager secrets로 주입',
        },
        {
          id: 'AwsSolutions-IAM5',
          reason:
            'ECR 인증 토큰 · 로그 스트림은 자원 단위 권한을 지원하지 않음 (CDK 실행 역할 기본 정책)',
        },
      ],
      true,
    );
  }
}
