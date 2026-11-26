import * as cdk from 'aws-cdk-lib';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as iam from 'aws-cdk-lib/aws-iam';
import { NagSuppressions } from 'cdk-nag';
import { Construct } from 'constructs';
import { PUBLIC_URL, runtimeList, TABLE_PREFIX } from '../config/env';
import { names } from '../config/names';
import { AppService, BootstrapSecrets } from '../constructs/service';
import type { AppStackProps } from './props';

/**
 * AutoBridge-Backend — Spring Boot(ECS Fargate) · ALB 대상 · Service Connect 클라이언트 (backend CI도 배포)
 */
export class BackendStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: AppStackProps) {
    super(scope, id, props);
    const n = names(this);
    const secret = (name: keyof BootstrapSecrets) =>
      ecs.Secret.fromSecretsManager(props.secrets[name]);
    const googleOauth = props.secrets['google-oauth'];

    const app = new AppService(this, 'Backend', {
      cluster: props.compute.cluster,
      image: 'backend',
      name: 'backend',
      securityGroup: props.network.sg.backend,
      cpu: 512,
      memoryLimitMiB: 1024,
      port: 8080,
      environment: {
        SPRING_PROFILES_ACTIVE: 'aws',
        AUTOBRIDGE_BUCKET: n.bucket,
        AUTOBRIDGE_TABLE_PREFIX: TABLE_PREFIX,
        AUTOBRIDGE_AI_API_URL: 'http://ai-api:8000',
        AUTOBRIDGE_EDGE_URL: 'http://edge-gateway:8090',
        AUTOBRIDGE_PUBLIC_URL: PUBLIC_URL,
        AUTOBRIDGE_AUTH_MODE: 'google',
        AUTOBRIDGE_SFN_PIPELINE_ARN: n.pipeline,
        AUTOBRIDGE_IOT_ENDPOINT: props.iotEndpoint,
      },
      secrets: {
        GOOGLE_CLIENT_ID: ecs.Secret.fromSecretsManager(googleOauth, 'GOOGLE_CLIENT_ID'),
        GOOGLE_CLIENT_SECRET: ecs.Secret.fromSecretsManager(googleOauth, 'GOOGLE_CLIENT_SECRET'),
        AUTOBRIDGE_SESSION_KEY: secret('session-key'),
        AUTOBRIDGE_ADMIN_EMAILS: secret('admin-emails'),
        AUTOBRIDGE_EDGE_SECRET: secret('edge-secret'),
        AUTOBRIDGE_INTERNAL_TOKEN: secret('internal-token'),
        ...runtimeList(this, 'meterDevices'),
        ...runtimeList(this, 'allowedEmails'),
        ...runtimeList(this, 'allowedDomains'),
      },
      healthCheckGracePeriod: cdk.Duration.seconds(120), // Spring 시작 시간
      stopTimeout: cdk.Duration.seconds(40), // Spring graceful 종료(25초)가 끝난 뒤 SIGKILL
    });
    app.service.attachToApplicationTargetGroup(props.compute.backendTargets);

    const allow = (actions: string[], ...resources: string[]) =>
      app.taskRole.addToPrincipalPolicy(new iam.PolicyStatement({ actions, resources }));
    allow(
      [
        'dynamodb:GetItem',
        'dynamodb:PutItem',
        'dynamodb:UpdateItem',
        'dynamodb:DeleteItem',
        'dynamodb:Query',
      ],
      ...n.tables,
    );
    allow(
      ['dynamodb:Scan'],
      ...['autobridge_registry', 'autobridge_devices'].map((t) => n.arn('dynamodb', `table/${t}`)),
    );
    allow(['s3:GetObject', 's3:PutObject'], `${n.bucketArn}/*`);
    // 없는 키를 403이 아니라 목록으로 판단 — backend가 실제로 나열하는 접두사만
    app.taskRole.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ['s3:ListBucket'],
        resources: [n.bucketArn],
        conditions: {
          StringLike: { 's3:prefix': ['uploads/*', 'pages/*', 'profiles/*', 'jobs/*'] },
        },
      }),
    );
    allow(['states:StartExecution'], n.pipeline);
    allow(
      ['iot:CreateThing', 'iot:UpdateThingShadow', 'iot:GetThingShadow'],
      n.arn('iot', 'thing/autobridge-*'),
    );

    NagSuppressions.addResourceSuppressions(
      app.taskRole,
      [
        {
          id: 'AwsSolutions-IAM5',
          reason:
            '와일드카드는 이름 접두사(table/autobridge_* · thing/autobridge-*) · 버킷 안 객체 · 나열 접두사 조건에 한정',
        },
      ],
      true,
    );
  }
}
