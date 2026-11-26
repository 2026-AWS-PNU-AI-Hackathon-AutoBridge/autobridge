import * as cdk from 'aws-cdk-lib';
import * as agentcore from 'aws-cdk-lib/aws-bedrockagentcore';
import * as iam from 'aws-cdk-lib/aws-iam';
import { NagSuppressions } from 'cdk-nag';
import { Construct } from 'constructs';
import { dataEnv } from '../config/env';
import { names } from '../config/names';
import { imageTag, repository } from '../constructs/service';

/** Runtime 2개 — 이름 · 쓰는 테이블 · S3 경로 (칸 소유는 docs/backend/data-model.md) */
const AGENTS = {
  repair: {
    name: 'autobridge_repair',
    putTables: ['autobridge_traces'],
    s3Read: ['pages/*'],
    s3Write: [] as string[],
  },
  ops: {
    name: 'autobridge_ops',
    // 경보 진단은 traces와 한 트랜잭션, 제어 제안은 notifications에 알림
    putTables: [
      'autobridge_diagnoses',
      'autobridge_control_requests',
      'autobridge_audit',
      'autobridge_blocked',
      'autobridge_traces',
      'autobridge_notifications',
    ],
    s3Read: ['profiles/*', 'pages/*'],
    s3Write: ['diagnoses/*'],
  },
} as const;
export type Agent = keyof typeof AGENTS;

/**
 * AutoBridge-Agent — AgentCore Runtime autobridge_repair · autobridge_ops (agent-runtime 이미지, arm64
 * · 퍼블릭 네트워크, ai CI도 배포)
 * 실행 역할: Bedrock · Code Interpreter · Memory · DynamoDB 읽기 · 자기 테이블 PutItem — Shadow 쓰기 권한 없음
 */
export class AgentStack extends cdk.Stack {
  readonly runtimeArns: Record<Agent, string>;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);
    const n = names(this);
    const { partition: p, region: r } = this;
    const repo = repository(this, 'agent-runtime');
    const uri = repo.repositoryUriForTag(imageTag(this, 'agent-runtime'));

    const arns: Partial<Record<Agent, string>> = {};
    for (const [agent, spec] of Object.entries(AGENTS) as [Agent, (typeof AGENTS)[Agent]][]) {
      const role = new iam.Role(this, `${agent}Role`, {
        roleName: `autobridge-agent-${agent}`,
        assumedBy: new iam.ServicePrincipal('bedrock-agentcore.amazonaws.com', {
          conditions: { StringEquals: { 'aws:SourceAccount': this.account } },
        }),
      });
      const allow = (
        actions: string[],
        resources: string[],
        conditions?: Record<string, unknown>,
      ) => role.addToPolicy(new iam.PolicyStatement({ actions, resources, conditions }));
      repo.grantPull(role);
      allow(
        [
          'logs:CreateLogGroup',
          'logs:CreateLogStream',
          'logs:PutLogEvents',
          'logs:DescribeLogStreams',
        ],
        [n.arn('logs', 'log-group:/aws/bedrock-agentcore/runtimes/*')],
      );
      allow(
        [
          'xray:PutTraceSegments',
          'xray:PutTelemetryRecords',
          'xray:GetSamplingRules',
          'xray:GetSamplingTargets',
        ],
        ['*'],
      );
      allow(['cloudwatch:PutMetricData'], ['*'], {
        StringEquals: { 'cloudwatch:namespace': 'bedrock-agentcore' },
      });
      allow(
        [
          'bedrock-agentcore:GetWorkloadAccessToken',
          'bedrock-agentcore:GetWorkloadAccessTokenForJWT',
          'bedrock-agentcore:GetWorkloadAccessTokenForUserId',
        ],
        [n.arn('bedrock-agentcore', 'workload-identity-directory/default*')],
      );
      allow(
        ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
        [
          n.arn('bedrock', 'inference-profile/*'),
          `arn:${p}:bedrock:${r}::foundation-model/*`,
          `arn:${p}:bedrock:::foundation-model/*`,
        ],
      );
      allow(
        [
          'bedrock-agentcore:StartCodeInterpreterSession',
          'bedrock-agentcore:InvokeCodeInterpreter',
          'bedrock-agentcore:StopCodeInterpreterSession',
          'bedrock-agentcore:GetCodeInterpreterSession',
        ],
        [
          `arn:${p}:bedrock-agentcore:${r}:aws:code-interpreter/*`,
          n.arn('bedrock-agentcore', 'code-interpreter/*'),
        ],
      );
      allow(
        [
          'bedrock-agentcore:CreateEvent',
          'bedrock-agentcore:ListEvents',
          'bedrock-agentcore:GetEvent',
          'bedrock-agentcore:RetrieveMemoryRecords',
          'bedrock-agentcore:ListMemoryRecords',
        ],
        [n.arn('bedrock-agentcore', 'memory/*')],
      );
      allow(['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:BatchGetItem'], [...n.tables]);
      allow(
        ['dynamodb:PutItem'],
        spec.putTables.map((t) => n.arn('dynamodb', `table/${t}`)),
      );
      allow(
        ['s3:GetObject'],
        spec.s3Read.map((k) => `${n.bucketArn}/${k}`),
      );
      if (spec.s3Write.length)
        allow(
          ['s3:PutObject'],
          spec.s3Write.map((k) => `${n.bucketArn}/${k}`),
        );

      const runtime = new agentcore.CfnRuntime(this, `${agent}Runtime`, {
        agentRuntimeName: spec.name,
        description: `AutoBridge ${agent} Agent`,
        agentRuntimeArtifact: { containerConfiguration: { containerUri: uri } },
        networkConfiguration: { networkMode: 'PUBLIC' },
        protocolConfiguration: 'HTTP',
        roleArn: role.roleArn,
        environmentVariables: { ...dataEnv(n.bucket), AUTOBRIDGE_AGENT: agent },
      });
      runtime.node.addDependency(role); // 역할 정책이 붙은 뒤 Runtime이 이미지를 받음
      arns[agent] = runtime.attrAgentRuntimeArn;
      new cdk.CfnOutput(this, `${agent}RuntimeArn`, { value: runtime.attrAgentRuntimeArn });

      NagSuppressions.addResourceSuppressions(
        role,
        [
          {
            id: 'AwsSolutions-IAM5',
            reason:
              '와일드카드는 이름 접두사(table/autobridge_* · Runtime 로그 그룹) · 버킷 안 경로 · 모델 목록 · AgentCore 관리형 Code Interpreter · Memory에 한정, ' +
              'ECR 인증 토큰 · X-Ray · PutMetricData(namespace 조건)는 자원 단위 권한 없음',
          },
        ],
        true,
      );
    }
    this.runtimeArns = arns as Record<Agent, string>;
  }
}
