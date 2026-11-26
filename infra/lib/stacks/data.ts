import * as fs from 'node:fs';
import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { NagSuppressions } from 'cdk-nag';
import { Construct } from 'constructs';
import { EMPTY_LIST, LOCAL_WEB, PUBLIC_URL, RUNTIME_LISTS } from '../config/env';

interface TableDef {
  name: string;
  partitionKey: string;
  sortKey: string | null;
  keyTypes: Record<string, 'S' | 'N'>;
  ttlAttribute: string | null;
  globalSecondaryIndexes: { name: string; partitionKey: string; sortKey: string | null }[];
}
/** 테이블 정의 원본 — docs/contracts/dynamodb-tables.json (계약) */
export const TABLES: TableDef[] = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../../docs/contracts/dynamodb-tables.json'), 'utf8'),
).tables;

/**
 * AutoBridge-Data — DynamoDB 테이블(계약 그대로) · 데이터 버킷 autobridge-aws-{account} · 운영 목록 SSM 파라미터.
 * 테이블 · 데이터 버킷은 스택을 지워도 남고(RETAIN), 테이블은 삭제 보호를 켠다 — 정리 절차는 docs/infra/operations.md "정리"
 */
export class DataStack extends cdk.Stack {
  readonly tables: Record<string, dynamodb.Table>;
  readonly bucket: s3.Bucket;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);
    const attr = (t: TableDef, name: string): dynamodb.Attribute => ({
      name,
      type:
        t.keyTypes[name] === 'N' ? dynamodb.AttributeType.NUMBER : dynamodb.AttributeType.STRING,
    });

    this.tables = Object.fromEntries(
      TABLES.map((t) => {
        const table = new dynamodb.Table(this, t.name, {
          tableName: t.name,
          partitionKey: attr(t, t.partitionKey),
          sortKey: t.sortKey ? attr(t, t.sortKey) : undefined,
          timeToLiveAttribute: t.ttlAttribute ?? undefined,
          billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
          pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
          deletionProtection: true,
          removalPolicy: cdk.RemovalPolicy.RETAIN,
        });
        for (const g of t.globalSecondaryIndexes) {
          table.addGlobalSecondaryIndex({
            indexName: g.name,
            partitionKey: attr(t, g.partitionKey),
            sortKey: g.sortKey ? attr(t, g.sortKey) : undefined,
          });
        }
        return [t.name, table];
      }),
    );

    // 데이터 버킷 — 미리 서명 주소 전용, CORS는 PUT · GET만
    this.bucket = new s3.Bucket(this, 'DataBucket', {
      bucketName: `autobridge-aws-${this.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      cors: [
        {
          allowedMethods: [s3.HttpMethods.PUT, s3.HttpMethods.GET],
          allowedOrigins: [PUBLIC_URL, LOCAL_WEB],
          allowedHeaders: ['*'],
          exposedHeaders: ['ETag'],
          maxAge: 3000,
        },
      ],
      // autoDeleteObjects를 끄면 CDK가 버킷의 자동 삭제 태그를 먼저 지워, 공급자가 사라질 때 객체를 비우지 않음
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    new cdk.CfnOutput(this, 'DataBucketName', { value: this.bucket.bucketName });

    for (const [id, p] of Object.entries(RUNTIME_LISTS)) {
      new ssm.StringParameter(this, `List-${id}`, {
        parameterName: p.name,
        stringValue: EMPTY_LIST,
        description: `${p.env} (comma separated)`,
      });
    }

    NagSuppressions.addResourceSuppressions(this.bucket, [
      {
        id: 'AwsSolutions-S1',
        reason:
          '미리 서명 주소로만 접근하고 발급 기록은 backend 로그에 남김 — 서버 접근 로그 버킷을 따로 두지 않음',
      },
    ]);
  }
}

/** CDK가 autoDeleteObjects용으로 넣는 공급자 Lambda (코드 · 역할을 고칠 수 없음) */
export function autoDeleteSuppressions(stack: cdk.Stack) {
  NagSuppressions.addResourceSuppressionsByPath(
    stack,
    `/${stack.stackName}/Custom::S3AutoDeleteObjectsCustomResourceProvider`,
    [
      { id: 'AwsSolutions-IAM4', reason: 'CDK 내장 autoDeleteObjects 공급자의 기본 실행 정책' },
      {
        id: 'AwsSolutions-L1',
        reason: 'CDK 내장 autoDeleteObjects 공급자의 런타임은 CDK 버전이 정함',
      },
    ],
    true,
  );
}
