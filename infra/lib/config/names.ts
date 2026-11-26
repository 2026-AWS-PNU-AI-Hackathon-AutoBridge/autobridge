import * as cdk from 'aws-cdk-lib';
import { TABLE_PREFIX } from './env';

/** 상태 머신 이름 — backend가 시작하고(AUTOBRIDGE_SFN_PIPELINE_ARN) Ops 스택이 지켜봄 */
export const PIPELINE_NAME = 'autobridge-pipeline';

/**
 * 이름으로 만든 ARN — 앱 스택이 다른 스택 출력에 묶이지 않게
 * (테이블 · 버킷 · 상태 머신 이름은 docs/contracts/ · docs/infra/interfaces.md)
 */
export const names = (stack: cdk.Stack) => {
  const { partition: p, region: r, account: a } = stack;
  const table = `arn:${p}:dynamodb:${r}:${a}:table/${TABLE_PREFIX}*`;
  return {
    bucket: `autobridge-aws-${a}`,
    bucketArn: `arn:${p}:s3:::autobridge-aws-${a}`,
    tables: [table, `${table}/index/*`],
    pipeline: `arn:${p}:states:${r}:${a}:stateMachine:${PIPELINE_NAME}`,
    arn: (service: string, resource: string) => `arn:${p}:${service}:${r}:${a}:${resource}`,
  };
};
