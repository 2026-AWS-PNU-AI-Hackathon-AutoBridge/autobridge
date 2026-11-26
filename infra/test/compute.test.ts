import { Match, Template } from 'aws-cdk-lib/assertions';
import { AllowedMethods } from 'aws-cdk-lib/aws-cloudfront';
import { built } from './app';

const { compute, web } = built;

describe('AutoBridge-Compute · /api', () => {
  const c = Template.fromStack(compute);
  test('클러스터 · Service Connect 이름 공간 autobridge', () => {
    c.hasResourceProperties('AWS::ECS::Cluster', { ClusterName: 'autobridge' });
    c.hasResourceProperties('AWS::ServiceDiscovery::HttpNamespace', { Name: 'autobridge' });
  });
  test('ALB 리스너 기본 403 · X-Origin-Verify가 맞을 때만 backend 대상', () => {
    c.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
      Port: 80,
      DefaultActions: [
        Match.objectLike({
          Type: 'fixed-response',
          FixedResponseConfig: Match.objectLike({ StatusCode: '403' }),
        }),
      ],
    });
    c.hasResourceProperties('AWS::ElasticLoadBalancingV2::ListenerRule', {
      Conditions: [
        {
          Field: 'http-header',
          HttpHeaderConfig: {
            HttpHeaderName: 'X-Origin-Verify',
            Values: [Match.stringLikeRegexp('resolve:secretsmanager:autobridge/origin-verify')],
          },
        },
      ],
      Actions: [Match.objectLike({ Type: 'forward' })],
    });
    c.hasResourceProperties('AWS::ElasticLoadBalancingV2::TargetGroup', {
      Port: 8080,
      TargetType: 'ip',
      HealthCheckPath: '/api/actuator/health/liveness',
    });
  });
  test('CloudFront /api/* → ALB — 캐시 끔 · 모든 메서드 · 뷰어 헤더 전달 · 비밀 헤더 · 함수 없음', () => {
    Template.fromStack(web).hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        CacheBehaviors: [
          Match.objectLike({
            PathPattern: '/api/*',
            CachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad',
            OriginRequestPolicyId: '33f36d7e-f396-46d9-90e0-52428a34d9dc',
            AllowedMethods: AllowedMethods.ALLOW_ALL.methods,
            FunctionAssociations: Match.absent(),
          }),
        ],
        Origins: Match.arrayWith([
          Match.objectLike({
            CustomOriginConfig: Match.objectLike({ OriginProtocolPolicy: 'http-only' }),
            OriginCustomHeaders: [
              {
                HeaderName: 'X-Origin-Verify',
                HeaderValue: Match.stringLikeRegexp('autobridge/origin-verify'),
              },
            ],
          }),
        ]),
      }),
    });
  });
});
