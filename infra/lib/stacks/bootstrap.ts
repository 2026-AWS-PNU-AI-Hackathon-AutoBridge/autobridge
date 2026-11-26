import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import { NagSuppressions } from 'cdk-nag';
import { Construct } from 'constructs';

/** GitHub 조직 · 레포 (OIDC 신뢰 조건 sub) */
export const GITHUB_ORG = '2026-AWS-PNU-AI-Hackathon-AutoBridge';
export const GITHUB_REPO = 'autobridge';
/** 조직 ID — immutable subject(`repo:<조직>@<조직 ID>/<레포>@<레포 ID>:…`)를 쓸 때만 sub에 들어감. 공개 값 */
export const GITHUB_ORG_ID = 358944286;
/** 배포 job이 쓰는 GitHub 환경 — 역할마다 자기 환경의 토큰만 믿음 */
export const DEPLOY_ENVIRONMENTS = {
  frontend: 'aws-frontend',
  backend: 'aws-backend',
  ai: 'aws-ai',
  infra: 'aws-infra',
} as const;

/** ECR 저장소 6개 = SSM /autobridge/<서비스>/image-tag 6개 */
export const SERVICES = ['backend', 'ai-api', 'edge', 'meter', 'steps', 'agent-runtime'] as const;
export type Service = (typeof SERVICES)[number];
const AI_SERVICES: Service[] = ['ai-api', 'edge', 'meter', 'steps', 'agent-runtime'];
/** ai CI가 cdk deploy --exclusively로 배포하는 스택 (.github/workflows/ai.yml deploy · rollback) */
export const AI_STACKS = [
  'AutoBridge-AiServices',
  'AutoBridge-Pipeline',
  'AutoBridge-Agent',
] as const;

/** 무작위 값이면 되는 비밀 — CDK가 처음 만들 때 한 번 생성 */
const GENERATED_SECRETS = [
  'edge-secret',
  'origin-verify',
  'internal-token',
  'session-key',
] as const;
/** 사람이 배포 뒤 넣는 비밀 — CDK는 값 없는 껍데기만 만들어 재배포로 덮이지 않게 함 */
const MANUAL_SECRETS = ['google-oauth', 'admin-emails', 'duckdns-token'] as const;
export type SecretName = (typeof GENERATED_SECRETS)[number] | (typeof MANUAL_SECRETS)[number];

/**
 * AutoBridge-Bootstrap — 다른 스택보다 먼저, 관리자 자격으로 배포 (docs/infra/deploy.md "3. Bootstrap")
 * ECR 6 · GitHub OIDC 공급자(새로 · 가져오기) · Actions 역할 6 · Secrets Manager 비밀 · 입구용 Elastic IP
 */
export class BootstrapStack extends cdk.Stack {
  readonly repositories: Record<Service, ecr.Repository>;
  readonly secrets: Record<SecretName, secretsmanager.Secret>;
  readonly edgeIp: ec2.CfnEIP;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);
    const { account, region, partition } = this;
    const arn = (service: string, resource: string, r = region, a = account) =>
      `arn:${partition}:${service}:${r}:${a}:${resource}`;
    const allow = (actions: string[], ...resources: string[]) =>
      new iam.PolicyStatement({ actions, resources });

    // ECR — 태그 변경 불가 · 최근 20개 · 푸시할 때 스캔
    this.repositories = Object.fromEntries(
      SERVICES.map((s) => [
        s,
        new ecr.Repository(this, `Repo-${s}`, {
          repositoryName: `autobridge-${s}`,
          imageTagMutability: ecr.TagMutability.IMMUTABLE,
          imageScanOnPush: true,
          lifecycleRules: [{ maxImageCount: 20 }],
          removalPolicy: cdk.RemovalPolicy.DESTROY,
          emptyOnDelete: true,
        }),
      ]),
    ) as Record<Service, ecr.Repository>;

    // 비밀 — 이름은 autobridge/<이름>, 값은 코드에 두지 않음
    const secrets: Partial<Record<SecretName, secretsmanager.Secret>> = {};
    for (const name of GENERATED_SECRETS) {
      secrets[name] = new secretsmanager.Secret(this, `Secret-${name}`, {
        secretName: `autobridge/${name}`,
        generateSecretString: { passwordLength: 48, excludePunctuation: true },
      });
    }
    for (const name of MANUAL_SECRETS) {
      const secret = new secretsmanager.Secret(this, `Secret-${name}`, {
        secretName: `autobridge/${name}`,
      });
      // 값 없이 만들기 (L2 기본값인 무작위 생성을 지움) — 값은 사람이 put-secret-value로 넣음
      (secret.node.defaultChild as secretsmanager.CfnSecret).addPropertyDeletionOverride(
        'GenerateSecretString',
      );
      secrets[name] = secret;
    }
    this.secrets = secrets as Record<SecretName, secretsmanager.Secret>;

    // 입구용 Elastic IP — Edge 스택(AutoBridge-Edge)은 연결만, 스택을 지워도 주소가 남음
    this.edgeIp = new ec2.CfnEIP(this, 'EdgeEip', {
      domain: 'vpc',
      tags: [{ key: 'Name', value: 'autobridge-edge' }],
    });
    this.edgeIp.applyRemovalPolicy(cdk.RemovalPolicy.RETAIN);
    new cdk.CfnOutput(this, 'EdgeIp', {
      value: this.edgeIp.attrPublicIp,
      description: 'Elastic IP for the DuckDNS A record (AutoBridge-Edge entry)',
    });

    // GitHub OIDC 공급자 (계정에 URL당 하나 — 이미 있으면 컨텍스트 autobridge:importGithubOidc=true로 가져다 씀)
    // + 역할 6개 (신뢰 조건 · 권한은 docs/infra/ci-cd.md "GitHub 역할")
    const github =
      this.node.tryGetContext('autobridge:importGithubOidc') === true
        ? iam.OidcProviderNative.fromOidcProviderArn(
            this,
            'GitHubOidc',
            `arn:${partition}:iam::${account}:oidc-provider/token.actions.githubusercontent.com`,
          )
        : new iam.OidcProviderNative(this, 'GitHubOidc', {
            url: 'https://token.actions.githubusercontent.com',
            clientIds: ['sts.amazonaws.com'],
          });
    const role = (name: string, sub: string[], outputId: string) => {
      const r = new iam.Role(this, name, {
        roleName: name,
        description: `GitHub Actions ${sub[0]}`,
        assumedBy: new iam.WebIdentityPrincipal(github.oidcProviderArn, {
          StringEquals: {
            'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
            'token.actions.githubusercontent.com:sub': sub,
          },
        }),
        maxSessionDuration: cdk.Duration.hours(1),
      });
      new cdk.CfnOutput(this, outputId, { value: r.roleArn });
      return r;
    };
    // sub는 이름 형식이 기본. 레포가 immutable subject를 쓰면 컨텍스트 autobridge:githubRepoId(또는 env
    // GITHUB_REPO_ID)로
    // 레포 ID를 넘겨 ID 형식을 함께 믿게 함 (docs/infra/deploy.md "2. OIDC sub 확인")
    const repoId = this.node.tryGetContext('autobridge:githubRepoId') ?? process.env.GITHUB_REPO_ID;
    if (repoId !== undefined && !/^[0-9]+$/.test(String(repoId)))
      throw new Error(`autobridge:githubRepoId는 숫자여야 함: ${repoId}`);
    const subs = (ctx: string) => [
      `repo:${GITHUB_ORG}/${GITHUB_REPO}:${ctx}`,
      ...(repoId ? [`repo:${GITHUB_ORG}@${GITHUB_ORG_ID}/${GITHUB_REPO}@${repoId}:${ctx}`] : []),
    ];
    const env = (part: keyof typeof DEPLOY_ENVIRONMENTS) =>
      subs(`environment:${DEPLOY_ENVIRONMENTS[part]}`);

    const frontend = role('autobridge-deploy-frontend', env('frontend'), 'FrontendDeployRoleArn');
    const backend = role('autobridge-deploy-backend', env('backend'), 'BackendDeployRoleArn');
    const ai = role('autobridge-deploy-ai', env('ai'), 'AiDeployRoleArn');
    const infra = role('autobridge-deploy-infra', env('infra'), 'InfraDeployRoleArn');
    // PR 검사용 — 쓰기 권한 없음 (eval: Bedrock 호출 · 채점 매뉴얼 읽기, plan: cdk diff)
    const evalRole = role('autobridge-ci-eval', subs('pull_request'), 'AiEvalRoleArn');
    const plan = role('autobridge-ci-plan', subs('pull_request'), 'InfraPlanRoleArn');

    // 공통 권한 조각
    const cdkRoles = (...kinds: string[]) =>
      allow(
        ['sts:AssumeRole'],
        ...kinds.map(
          (k) =>
            `arn:${partition}:iam::${account}:role/cdk-hnb659fds-${k}-role-${account}-${region}`,
        ),
      );
    const allCdkRoles = cdkRoles('deploy', 'file-publishing', 'image-publishing', 'lookup');
    // GetParameters = 배포 전 지금 태그를 한 번에 읽어 롤백용으로 남김(ai.yml · backend.yml prepare), GetParameter =
    // scripts/image-tags.sh
    const readImageTags = allow(
      ['ssm:GetParameter', 'ssm:GetParameters'],
      arn('ssm', 'parameter/autobridge/*/image-tag'),
    );
    const putImageTags = (services: Service[]) =>
      allow(
        ['ssm:PutParameter'],
        ...services.map((s) => arn('ssm', `parameter/autobridge/${s}/*`)),
      );
    const autobridgeStacks = arn('cloudformation', 'stack/AutoBridge-*/*');
    /** ai CI가 배포하는 스택 — 배포 전 스택이 있는지 DescribeStacks로 확인(없으면 첫 배포 전이라 cdk deploy를 건너뜀) */
    const aiStacks = AI_STACKS.map((s) => arn('cloudformation', `stack/${s}/*`));
    const smoke = [
      allow(['states:ListStateMachines', 'bedrock-agentcore:ListAgentRuntimes'], '*'),
      allow(['states:StartExecution'], arn('states', 'stateMachine:autobridge-pipeline')),
      allow(['states:DescribeExecution'], arn('states', 'execution:autobridge-pipeline:*')),
      allow(['dynamodb:Query'], arn('dynamodb', 'table/autobridge_telemetry')),
      allow(['ssm:GetParameter'], arn('ssm', 'parameter/autobridge/meter-devices')), // 현장 값을 볼 가상 미터 설비
    ];
    const pushTo = (r: iam.Role, services: Service[]) =>
      services.forEach((s) => {
        this.repositories[s].grantPullPush(r);
        this.repositories[s].grant(r, 'ecr:DescribeImages'); // 이미 있는 태그면 다시 만들지 않음
      });

    // frontend — 웹 버킷(Web 스택, 이름 autobridge-web*) · CloudFront 무효화
    [
      allow(['s3:ListBucket'], `arn:${partition}:s3:::autobridge-web*`),
      allow(['s3:GetObject', 's3:PutObject'], `arn:${partition}:s3:::autobridge-web*/*`),
      allow(['cloudfront:CreateInvalidation'], arn('cloudfront', 'distribution/*', '')),
    ].forEach((s) => frontend.addToPolicy(s));

    // backend
    pushTo(backend, ['backend']);
    [
      putImageTags(['backend']),
      readImageTags,
      allCdkRoles,
      allow(['cloudformation:DescribeStacks'], autobridgeStacks),
    ].forEach((s) => backend.addToPolicy(s));

    // ai
    pushTo(ai, AI_SERVICES);
    [
      putImageTags(AI_SERVICES),
      readImageTags,
      allCdkRoles,
      allow(['cloudformation:DescribeStacks'], ...aiStacks),
      ...smoke,
    ].forEach((s) => ai.addToPolicy(s));

    // infra — deployed-ref = 스모크를 통과한 마지막 배포 커밋 (자동 롤백 기준), DescribeStacks = 롤백 뒤 남은 스택 확인
    const deployedRef = allow(
      ['ssm:GetParameter', 'ssm:PutParameter'],
      arn('ssm', 'parameter/autobridge/infra/deployed-ref'),
    );
    [
      allCdkRoles,
      readImageTags,
      deployedRef,
      allow(['cloudformation:DescribeStacks'], autobridgeStacks),
      ...smoke,
    ].forEach((s) => infra.addToPolicy(s));

    // ai PR 정확도 회귀 — Bedrock 호출 + 정답표 채점용 매뉴얼 읽기(공개 레포에 넣지 않고 데이터 버킷 eval/manuals/에 둠).
    // 버킷 이름은 Data 스택 규칙(autobridge-aws-{account})을 ARN 문자열로 — 스택 사이 참조를 만들지 않음
    evalRole.addToPolicy(
      allow(
        ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
        arn('bedrock', 'inference-profile/*'),
        arn('bedrock', 'foundation-model/*', region, ''),
        `arn:${partition}:bedrock:::foundation-model/*`,
      ),
    );
    evalRole.addToPolicy(
      allow(['s3:GetObject'], `arn:${partition}:s3:::autobridge-aws-${account}/eval/manuals/*`),
    );

    // infra PR cdk diff — lookup 역할 · CloudFormation 읽기 · 이미지 태그 읽기
    [
      cdkRoles('lookup'),
      readImageTags,
      allow(['cloudformation:ListStacks'], '*'),
      allow(
        [
          'cloudformation:DescribeStacks',
          'cloudformation:GetTemplate',
          'cloudformation:GetTemplateSummary',
        ],
        autobridgeStacks,
      ),
    ].forEach((s) => plan.addToPolicy(s));

    NagSuppressions.addResourceSuppressions(
      [frontend, backend, ai, infra, evalRole, plan],
      [
        {
          id: 'AwsSolutions-IAM5',
          reason:
            '와일드카드는 이름 접두사(autobridge-*, AutoBridge-*, image-tag 경로) · 실행 ARN · 모델 목록에 한정. ' +
            'ecr:GetAuthorizationToken · List* 계열은 자원 단위 권한을 지원하지 않음',
        },
      ],
      true,
    );
    NagSuppressions.addResourceSuppressions(Object.values(this.secrets), [
      {
        id: 'AwsSolutions-SMG4',
        reason:
          'OAuth · DuckDNS · 관리자 이메일은 외부에서 받은 값이고, 무작위 토큰은 쓰는 서비스를 함께 재배포해야 해 자동 교체 대신 수동 교체(docs/infra/operations.md "비밀 바꾸기")',
      },
    ]);
  }
}
