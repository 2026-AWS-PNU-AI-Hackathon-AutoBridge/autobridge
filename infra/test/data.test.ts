import { Match, Template } from 'aws-cdk-lib/assertions';
import { EMPTY_LIST, LOCAL_WEB, PUBLIC_URL, RUNTIME_LISTS } from '../lib/config/env';
import { TABLES } from '../lib/stacks/data';
import { built } from './app';

const { data } = built;

describe('AutoBridge-Data', () => {
  const d = Template.fromStack(data);
  test('테이블 16개 — 계약의 키 · GSI · TTL 그대로', () => {
    d.resourceCountIs('AWS::DynamoDB::Table', 16);
    expect(TABLES).toHaveLength(16);
    for (const t of TABLES) {
      d.hasResourceProperties('AWS::DynamoDB::Table', {
        TableName: t.name,
        KeySchema: [
          { AttributeName: t.partitionKey, KeyType: 'HASH' },
          ...(t.sortKey ? [{ AttributeName: t.sortKey, KeyType: 'RANGE' }] : []),
        ],
        TimeToLiveSpecification: t.ttlAttribute
          ? { AttributeName: t.ttlAttribute, Enabled: true }
          : Match.absent(),
        GlobalSecondaryIndexes: t.globalSecondaryIndexes.length
          ? t.globalSecondaryIndexes.map((g) => Match.objectLike({ IndexName: g.name }))
          : Match.absent(),
        BillingMode: 'PAY_PER_REQUEST',
      });
    }
    d.allResources('AWS::DynamoDB::Table', {
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
    });
    d.allResourcesProperties('AWS::DynamoDB::Table', { DeletionProtectionEnabled: true });
  });
  test('데이터 버킷 — 퍼블릭 차단 · CORS PUT · GET (화면 주소 · 로컬 화면) · 스택을 지워도 남음', () => {
    d.hasResourceProperties('AWS::S3::Bucket', {
      BucketName: { 'Fn::Join': ['', ['autobridge-aws-', { Ref: 'AWS::AccountId' }]] },
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      CorsConfiguration: {
        CorsRules: [
          Match.objectLike({
            AllowedMethods: ['PUT', 'GET'],
            AllowedOrigins: [PUBLIC_URL, LOCAL_WEB],
          }),
        ],
      },
    });
    d.allResources('AWS::S3::Bucket', { DeletionPolicy: 'Retain' });
    d.resourceCountIs('Custom::S3AutoDeleteObjects', 0);
  });
  test('운영 목록 SSM 파라미터 3개 — 빈 목록(",")으로 만들고 값은 사람이 바꿈', () => {
    d.resourceCountIs('AWS::SSM::Parameter', 3);
    for (const p of Object.values(RUNTIME_LISTS)) {
      d.hasResourceProperties('AWS::SSM::Parameter', {
        Name: p.name,
        Type: 'String',
        Value: EMPTY_LIST,
      });
    }
  });
});
