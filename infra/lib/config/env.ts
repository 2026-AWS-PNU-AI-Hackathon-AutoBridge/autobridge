import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';

/** 리전 — 서울 고정 (bin/autobridge.ts · 시험이 같은 값을 씀) */
export const REGION = 'ap-northeast-2';

/** 화면 주소 — 데이터 버킷 CORS · Google OAuth 리디렉트 · Caddy 사이트 주소. 예시 값이므로 배포하는 사람이 자기 도메인으로 바꾼다 (infra/edge/Caddyfile · setup/github.sh도 같게) */
export const PUBLIC_URL = 'https://autobridge-ai.duckdns.org';
/** 로컬 화면(scripts/dev.sh · compose) — 데이터 버킷 CORS */
export const LOCAL_WEB = 'http://localhost:3000';

/** DynamoDB 테이블 이름 접두사 — 테이블 이름은 docs/contracts/dynamodb-tables.json */
export const TABLE_PREFIX = 'autobridge_';
/** 사이트 — IoT 주제 autobridge/<site>/… · 설비 GSI bySite의 파티션 키 */
export const SITE = 'main';

/** 데이터를 읽고 쓰는 Lambda · AgentCore Runtime 공통 환경 변수 — 운영 모드 · 데이터 버킷 · 테이블 접두사 · 사이트 */
export const dataEnv = (bucket: string) => ({
  AUTOBRIDGE_ENV: 'aws',
  AUTOBRIDGE_BUCKET: bucket,
  AUTOBRIDGE_TABLE_PREFIX: TABLE_PREFIX,
  AUTOBRIDGE_SITE: SITE,
});

/**
 * 운영 중에 바꾸는 목록 — ECS 작업이 시작할 때 env로 받음(값을 바꾼 뒤 서비스 재배포).
 * SSM은 빈 값을 받지 않아 빈 목록을 ","로 둔다(읽는 쪽이 빈 칸을 버림).
 * CloudFormation은 템플릿 값이 바뀔 때만 덮어쓰므로 사람이 넣은 값은 배포해도 남는다 — 아래 기본값을 바꾸지 말 것.
 */
export const RUNTIME_LISTS = {
  /** 가상 미터로 다루는 설비 deviceId — backend(C4 · E4) · meter 작업 */
  meterDevices: { name: '/autobridge/meter-devices', env: 'AUTOBRIDGE_METER_DEVICES' },
  /** 로그인을 허용할 이메일 · 도메인 — 둘 다 비면 관리자(Secrets autobridge/admin-emails)만 */
  allowedEmails: { name: '/autobridge/allowed-emails', env: 'AUTOBRIDGE_ALLOWED_EMAILS' },
  allowedDomains: { name: '/autobridge/allowed-domains', env: 'AUTOBRIDGE_ALLOWED_DOMAINS' },
} as const;
export const EMPTY_LIST = ',';

/** 운영 목록(Data 스택의 SSM 파라미터)을 ECS secrets로 — 이름으로 참조해 스택 출력에 묶이지 않음 */
export const runtimeList = (scope: Construct, key: keyof typeof RUNTIME_LISTS) => ({
  [RUNTIME_LISTS[key].env]: ecs.Secret.fromSsmParameter(
    ssm.StringParameter.fromStringParameterName(scope, `List-${key}`, RUNTIME_LISTS[key].name),
  ),
});
