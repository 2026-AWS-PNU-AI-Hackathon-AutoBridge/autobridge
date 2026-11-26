import * as cdk from 'aws-cdk-lib';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as iam from 'aws-cdk-lib/aws-iam';
import { NagSuppressions } from 'cdk-nag';
import { Construct } from 'constructs';
import { runtimeList, TABLE_PREFIX } from '../config/env';
import { names } from '../config/names';
import { AppService } from '../constructs/service';
import type { Agent } from './agent';
import type { AppStackProps } from './props';

/**
 * ai-api 작업 · 파이프라인 Lambda 공통 권한 — Bedrock · S3 · DynamoDB · Textract · Transcribe(시작 · 조회 · 끝난 작업
 * 지우기) · AgentCore 호출
 */
export function grantAi(role: iam.IGrantable, stack: cdk.Stack) {
  const n = names(stack);
  const add = (actions: string[], ...resources: string[]) =>
    role.grantPrincipal.addToPrincipalPolicy(new iam.PolicyStatement({ actions, resources }));
  add(
    ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
    n.arn('bedrock', 'inference-profile/*'),
    `arn:${stack.partition}:bedrock:${stack.region}::foundation-model/*`,
    `arn:${stack.partition}:bedrock:::foundation-model/*`,
  );
  add(['s3:GetObject', 's3:PutObject'], `${n.bucketArn}/*`);
  add(['s3:ListBucket'], n.bucketArn);
  add(
    [
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
      'dynamodb:DeleteItem',
      'dynamodb:Query',
      'dynamodb:BatchGetItem',
      'dynamodb:BatchWriteItem',
    ],
    ...n.tables,
  );
  // 등록부 전체 비교(I5 장치 인식 · 정기 시험)만 Scan — 다른 표는 Query로 읽음
  add(['dynamodb:Scan'], n.arn('dynamodb', 'table/autobridge_registry'));
  add(
    [
      'textract:DetectDocumentText',
      'textract:AnalyzeDocument',
      'textract:StartDocumentAnalysis',
      'textract:GetDocumentAnalysis',
      'transcribe:StartTranscriptionJob',
      'transcribe:GetTranscriptionJob',
      'transcribe:DeleteTranscriptionJob',
    ],
    '*',
  );
  add(['bedrock-agentcore:InvokeAgentRuntime'], n.arn('bedrock-agentcore', 'runtime/autobridge_*'));
}

export interface AiServicesStackProps extends AppStackProps {
  /** Agent 스택의 Runtime ARN — AUTOBRIDGE_REPAIR_RUNTIME_ARN · AUTOBRIDGE_OPS_RUNTIME_ARN */
  readonly runtimes: Record<Agent, string>;
}

/**
 * AutoBridge-AiServices — ai-api · 게이트웨이(edge) · 가상 미터(meter) ECS 서비스 (ai CI도 배포)
 * Service Connect: ai-api:8000(backend가 부름) · edge-gateway:8090(ai-api가 I5 /identify) ·
 * virtual-meter:5020(게이트웨이가 Modbus로 읽음)
 */
export class AiServicesStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: AiServicesStackProps) {
    super(scope, id, props);
    const n = names(this);
    const { cluster } = props.compute;
    const { sg } = props.network;
    const common = {
      AUTOBRIDGE_BUCKET: n.bucket,
      AUTOBRIDGE_TABLE_PREFIX: TABLE_PREFIX,
      AUTOBRIDGE_IOT_MODE: 'aws',
      AUTOBRIDGE_IOT_ENDPOINT: props.iotEndpoint,
      AUTOBRIDGE_EDGE_URL: 'http://edge-gateway:8090', // ai-api → 게이트웨이 /identify (I5, Service Connect)
    };
    // 내부 토큰 — ai-api(I1~I8) · 게이트웨이 HTTP(/identify · /local/shadow) 공통
    const internalToken = {
      AUTOBRIDGE_INTERNAL_TOKEN: ecs.Secret.fromSecretsManager(props.secrets['internal-token']),
    };

    const api = new AppService(this, 'AiApi', {
      cluster,
      image: 'ai-api',
      name: 'ai-api',
      securityGroup: sg.aiApi,
      cpu: 512,
      memoryLimitMiB: 1024,
      port: 8000,
      serviceConnectName: 'ai-api',
      environment: {
        ...common,
        AUTOBRIDGE_REPAIR_RUNTIME_ARN: props.runtimes.repair,
        AUTOBRIDGE_OPS_RUNTIME_ARN: props.runtimes.ops,
      },
      secrets: internalToken,
      // I8 /health — 토큰 없이 (이미지에 curl이 없어 python으로)
      healthCheck: {
        command: [
          'CMD',
          'python',
          '-c',
          "import urllib.request; urllib.request.urlopen('http://localhost:8000/health', timeout=2)",
        ],
        startPeriod: cdk.Duration.seconds(30),
      },
    });
    grantAi(api.taskRole, this);

    // 게이트웨이 · 가상 미터는 옛 작업이 내려간 뒤 새 작업이 뜸 — MQTT client ID(autobridge-edge · autobridge-meter)가 겹치지
    // 않게
    const oneAtATime = { minHealthyPercent: 0, maxHealthyPercent: 100 };
    const edge = new AppService(this, 'Edge', {
      cluster,
      image: 'edge',
      name: 'edge',
      securityGroup: sg.edge,
      cpu: 256,
      memoryLimitMiB: 512,
      ...oneAtATime,
      port: 8090,
      serviceConnectName: 'edge-gateway',
      // 미터 주소는 환경 변수가 아니라 설비마다 config Shadow의 connection(host · port)으로 받음
      environment: common,
      secrets: internalToken,
    });
    const meter = new AppService(this, 'Meter', {
      cluster,
      image: 'meter',
      name: 'meter',
      securityGroup: sg.meter,
      cpu: 256,
      memoryLimitMiB: 512,
      ...oneAtATime,
      port: 5020,
      serviceConnectName: 'virtual-meter',
      environment: { ...common, AUTOBRIDGE_METER_PORT: '5020' },
      // 따라갈 가상 미터 deviceId(쉼표) — 정책이 autobridge-* twin 주제만 허용해 설비 이름을 알아야 구독함
      secrets: runtimeList(this, 'meterDevices'),
    });

    const iotArn = (resource: string) => n.arn('iot', resource);
    const shadows = (prefix: 'topic' | 'topicfilter', shadowNames: string[]) =>
      shadowNames.map((s) => iotArn(`${prefix}/$aws/things/autobridge-*/shadow/name/${s}/*`));
    const allow = (role: iam.IRole, actions: string[], ...resources: string[]) =>
      role.addToPrincipalPolicy(new iam.PolicyStatement({ actions, resources }));

    // 게이트웨이 — 텔레메트리 발행 · named Shadow(config · command · twin) · 프로파일 읽기 · 지표 · 시작할 때 설비 목록
    const named = ['config', 'command', 'twin'];
    allow(edge.taskRole, ['iot:Connect'], iotArn('client/autobridge-edge'));
    allow(
      edge.taskRole,
      ['iot:Publish'],
      iotArn('topic/autobridge/main/*'),
      ...shadows('topic', named),
    );
    allow(edge.taskRole, ['iot:Receive'], ...shadows('topic', named));
    allow(edge.taskRole, ['iot:Subscribe'], ...shadows('topicfilter', named));
    allow(edge.taskRole, ['s3:GetObject'], `${n.bucketArn}/profiles/*`);
    allow(
      edge.taskRole,
      ['dynamodb:Query'],
      n.arn('dynamodb', 'table/autobridge_devices/index/bySite'),
    );
    edge.taskRole.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ['cloudwatch:PutMetricData'],
        resources: ['*'],
        conditions: { StringEquals: { 'cloudwatch:namespace': 'AutoBridge/Meter' } },
      }),
    );

    // 가상 미터 — twin Shadow만
    allow(meter.taskRole, ['iot:Connect'], iotArn('client/autobridge-meter'));
    allow(meter.taskRole, ['iot:Publish', 'iot:Receive'], ...shadows('topic', ['twin']));
    allow(meter.taskRole, ['iot:Subscribe'], ...shadows('topicfilter', ['twin']));

    NagSuppressions.addResourceSuppressions(
      [api.taskRole, edge.taskRole, meter.taskRole],
      [
        {
          id: 'AwsSolutions-IAM5',
          reason:
            '와일드카드는 이름 접두사(table/autobridge_* · thing autobridge-* Shadow 주제 · runtime/autobridge_*) · 버킷 안 객체 · 모델 목록에 한정. ' +
            'Textract · Transcribe · PutMetricData는 자원 단위 권한을 지원하지 않음 (PutMetricData는 namespace 조건)',
        },
      ],
      true,
    );
  }
}
