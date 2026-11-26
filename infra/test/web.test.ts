import { Match, Template } from 'aws-cdk-lib/assertions';
import { contentSecurityPolicy } from '../lib/stacks/web';
import { built } from './app';

const { web } = built;

describe('AutoBridge-Web', () => {
  const w = Template.fromStack(web);
  test('웹 버킷 autobridge-web-{account} · OAC · 퍼블릭 차단', () => {
    w.hasResourceProperties('AWS::S3::Bucket', {
      BucketName: { 'Fn::Join': ['', ['autobridge-web-', { Ref: 'AWS::AccountId' }]] },
      PublicAccessBlockConfiguration: Match.objectLike({ BlockPublicPolicy: true }),
    });
    w.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
  });
  test('기본 동작에 경로 바꾸기 함수 · 출력 3개', () => {
    w.hasResourceProperties('AWS::CloudFront::Function', {
      FunctionCode: Match.stringLikeRegexp('/index.html'),
      FunctionConfig: Match.objectLike({ Runtime: 'cloudfront-js-2.0' }),
    });
    w.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultRootObject: 'index.html',
        DefaultCacheBehavior: Match.objectLike({
          FunctionAssociations: [Match.objectLike({ EventType: 'viewer-request' })],
        }),
      }),
    });
    ['WebBucket', 'CfDistributionId', 'CfDomainName'].forEach((o) => w.hasOutput(o, {}));
  });
  test('보안 응답 헤더 — 화면 · /api 모두 CSP · HSTS · nosniff · Referrer-Policy · frame-ancestors', () => {
    const csp = contentSecurityPolicy('https://data.example');
    expect(csp).toContain("script-src 'self';");
    expect(csp).toContain("connect-src 'self' https://data.example");
    expect(csp).toContain("img-src 'self' data: blob: https://data.example");
    expect(csp).toContain("frame-ancestors 'none'");
    w.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: Match.objectLike({
        SecurityHeadersConfig: Match.objectLike({
          ContentSecurityPolicy: { ContentSecurityPolicy: Match.anyValue(), Override: true },
          StrictTransportSecurity: Match.objectLike({ AccessControlMaxAgeSec: 31536000 }),
          ContentTypeOptions: { Override: true },
          ReferrerPolicy: { ReferrerPolicy: 'strict-origin-when-cross-origin', Override: true },
        }),
        CustomHeadersConfig: {
          Items: [
            {
              Header: 'Permissions-Policy',
              Value: 'camera=(), geolocation=(), microphone=(self)',
              Override: true,
            },
          ],
        },
      }),
    });
    const config = Object.values(w.findResources('AWS::CloudFront::Distribution'))[0].Properties
      .DistributionConfig;
    for (const behavior of [config.DefaultCacheBehavior, ...config.CacheBehaviors]) {
      expect(behavior.ResponseHeadersPolicyId).toEqual({
        Ref: expect.stringMatching(/SecurityHeaders/),
      });
    }
  });
});
