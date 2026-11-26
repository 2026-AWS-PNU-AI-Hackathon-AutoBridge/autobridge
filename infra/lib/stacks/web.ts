import * as cdk from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { NagSuppressions } from 'cdk-nag';
import { Construct } from 'constructs';
import { autoDeleteSuppressions } from './data';

/** 확장자 없는 경로 → /index.html (화면 라우팅). /api/*에는 붙이지 않음 */
const REWRITE = `function handler(event) {
  var r = event.request;
  if (!/\\.[^/]+$/.test(r.uri)) r.uri = '/index.html';
  return r;
}`;

export interface WebStackProps extends cdk.StackProps {
  /** /api/* 동작의 원본 (Compute 스택 ALB). 없으면 기본 동작만 */
  readonly api?: cloudfront.IOrigin;
}

/**
 * 화면이 실제로 부르는 출처 — 자기 자신(/api 포함)과 데이터 버킷의 미리 서명 주소(업로드 PUT · 근거 쪽 그림 · 산출물 받기).
 * Google 로그인은 /api/oauth2/... 로 이동한 뒤 backend가 302로 보내는 최상위 이동이라 form-action · connect-src에 넣지 않음.
 * 스타일은 React style 속성이 쓰므로 'unsafe-inline'을 둔다(스크립트는 막음)
 */
export function contentSecurityPolicy(dataBucketOrigin: string): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${dataBucketOrigin}`,
    `connect-src 'self' ${dataBucketOrigin}`,
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * AutoBridge-Web — 웹 버킷(autobridge-web-{account}, OAC) · CloudFront · 보안 응답 헤더
 * 출력 WebBucket · CfDistributionId → setup/github.sh의 WEB_BUCKET · CF_DISTRIBUTION_ID, CfDomainName
 * → Edge 스택 Caddy
 */
export class WebStack extends cdk.Stack {
  readonly distribution: cloudfront.Distribution;

  constructor(scope: Construct, id: string, props: WebStackProps = {}) {
    super(scope, id, props);
    const bucket = new s3.Bucket(this, 'Bucket', {
      bucketName: `autobridge-web-${this.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });
    const rewrite = new cloudfront.Function(this, 'Rewrite', {
      functionName: 'autobridge-web-rewrite',
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(REWRITE),
    });
    const dataBucketOrigin = `https://autobridge-aws-${this.account}.s3.${this.region}.amazonaws.com`;
    const securityHeaders = new cloudfront.ResponseHeadersPolicy(this, 'SecurityHeaders', {
      responseHeadersPolicyName: 'autobridge-security-headers',
      securityHeadersBehavior: {
        contentSecurityPolicy: {
          contentSecurityPolicy: contentSecurityPolicy(dataBucketOrigin),
          override: true,
        },
        strictTransportSecurity: {
          accessControlMaxAge: cdk.Duration.days(365),
          includeSubdomains: true,
          override: true,
        },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: {
          referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
          override: true,
        },
      },
      // 음성 요청(A3)만 마이크를 씀
      customHeadersBehavior: {
        customHeaders: [
          {
            header: 'Permissions-Policy',
            value: 'camera=(), geolocation=(), microphone=(self)',
            override: true,
          },
        ],
      },
    });
    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: 'AutoBridge',
      defaultRootObject: 'index.html',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(bucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: securityHeaders,
        functionAssociations: [
          { function: rewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
        ],
      },
      additionalBehaviors: props.api
        ? {
            '/api/*': {
              origin: props.api,
              viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
              allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
              cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
              originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_AND_CLOUDFRONT_2022,
              responseHeadersPolicy: securityHeaders,
            },
          }
        : undefined,
    });

    new cdk.CfnOutput(this, 'WebBucket', { value: bucket.bucketName });
    new cdk.CfnOutput(this, 'CfDistributionId', { value: this.distribution.distributionId });
    new cdk.CfnOutput(this, 'CfDomainName', { value: this.distribution.distributionDomainName });

    NagSuppressions.addResourceSuppressions(bucket, [
      {
        id: 'AwsSolutions-S1',
        reason: '빌드 결과물만 담는 정적 버킷 — 요청 통계는 CloudFront 지표로 봄',
      },
    ]);
    NagSuppressions.addResourceSuppressions(this.distribution, [
      { id: 'AwsSolutions-CFR1', reason: '공개 서비스 — 지역 제한 없음' },
      {
        id: 'AwsSolutions-CFR2',
        reason:
          'WAF 대신 backend의 요청 수 제한(작업별 메모리 토큰 버킷: 쓰기 · AI 호출 · 로그인) — ' +
          'IP 단위 대량 공격은 막지 못함 (docs/infra/operations.md "보안")',
      },
      { id: 'AwsSolutions-CFR3', reason: '접근 로그 대신 backend 요청 로그(requestId)' },
      {
        id: 'AwsSolutions-CFR4',
        reason:
          '입구(Caddy)가 TLS를 끝내고, 기본 *.cloudfront.net 인증서는 최소 TLS 버전을 고를 수 없음',
      },
      {
        id: 'AwsSolutions-CFR5',
        reason:
          'ALB 원본은 HTTP 80 — ALB용 도메인 인증서가 없음. CloudFront 접두사 목록 · X-Origin-Verify · ' +
          'backend의 X-Edge-Secret 검사로 제한 (docs/infra/operations.md "보안")',
      },
    ]);
    autoDeleteSuppressions(this);
  }
}
