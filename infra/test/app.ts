// 시험 공용 — 앱(bin/autobridge.ts)과 같은 buildApp으로 스택 12개를 만든다. 시험 파일마다 한 번 만들어짐 (jest 모듈 격리)
import * as cdk from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildApp } from '../lib/app';
import { REGION } from '../lib/config/env';

/** 계정 없이 합성 (AZ 조회 · 자격 증명 없음) */
export const env = { region: REGION };
export const app = new cdk.App();
export const built = buildApp(app, env);

/** 역할 이름 일부(논리 ID)가 맞는 IAM 정책의 [동작, 자원 JSON] 목록 */
export const statements = (t: Template, role: string) =>
  Object.values(t.findResources('AWS::IAM::Policy'))
    .filter((p) => JSON.stringify(p.Properties.Roles).includes(role))
    .flatMap(
      (p) =>
        p.Properties.PolicyDocument.Statement as { Action: string | string[]; Resource: unknown }[],
    )
    .map((st) => [[st.Action].flat().join(','), JSON.stringify(st.Resource)] as const);

/** 작업 정의(family)의 첫 컨테이너 정의 */
export const container = (t: Template, family: string) =>
  Object.values(t.findResources('AWS::ECS::TaskDefinition', { Properties: { Family: family } }))[0]
    .Properties.ContainerDefinitions[0];
