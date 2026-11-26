import * as cdk from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as servicediscovery from 'aws-cdk-lib/aws-servicediscovery';
import { NagSuppressions } from 'cdk-nag';
import { Construct } from 'constructs';
import type { NetworkStack } from './network';

export interface ComputeStackProps extends cdk.StackProps {
  readonly network: NetworkStack;
}

/**
 * AutoBridge-Compute — ECS 클러스터 · Service Connect 이름 공간 autobridge · ALB(기본 403, X-Origin-Verify가
 * 맞을 때만 Spring)
 * CloudFront /api/* 원본(apiOrigin)을 Web 스택에 줌.
 * CloudFront → ALB는 HTTP다: ALB 주소에 붙일 ACM 인증서(검증 가능한 도메인)가 없음. 옮길 길은 docs/infra/operations.md "보안"
 */
export class ComputeStack extends cdk.Stack {
  readonly cluster: ecs.Cluster;
  readonly backendTargets: elbv2.ApplicationTargetGroup;
  readonly apiOrigin: cloudfront.IOrigin;

  constructor(scope: Construct, id: string, props: ComputeStackProps) {
    super(scope, id, props);
    const { vpc, sg } = props.network;
    this.cluster = new ecs.Cluster(this, 'Cluster', { clusterName: 'autobridge', vpc });
    // Service Connect — backend → http://ai-api:8000, edge → virtual-meter:5020
    this.cluster.addDefaultCloudMapNamespace({
      name: 'autobridge',
      type: servicediscovery.NamespaceType.HTTP,
      useForServiceConnect: true,
    });

    const alb = new elbv2.ApplicationLoadBalancer(this, 'Alb', {
      loadBalancerName: 'autobridge',
      vpc,
      internetFacing: true,
      securityGroup: sg.alb,
      dropInvalidHeaderFields: true,
    });
    // 기본 동작 403 — CloudFront가 붙이는 비밀 헤더가 맞을 때만 Spring으로 (값은 Secrets Manager
    // autobridge/origin-verify)
    const listener = alb.addListener('Http', {
      port: 80,
      open: false,
      defaultAction: elbv2.ListenerAction.fixedResponse(403, {
        contentType: 'text/plain',
        messageBody: 'Forbidden',
      }),
    });
    this.backendTargets = new elbv2.ApplicationTargetGroup(this, 'Backend', {
      targetGroupName: 'autobridge-backend',
      vpc,
      port: 8080,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP,
      deregistrationDelay: cdk.Duration.seconds(30),
      healthCheck: { path: '/api/actuator/health/liveness', healthyHttpCodes: '200' },
    });
    const originVerify = cdk.SecretValue.secretsManager('autobridge/origin-verify').unsafeUnwrap();
    listener.addAction('OriginVerified', {
      priority: 1,
      conditions: [elbv2.ListenerCondition.httpHeader('X-Origin-Verify', [originVerify])],
      action: elbv2.ListenerAction.forward([this.backendTargets]),
    });

    this.apiOrigin = new origins.HttpOrigin(alb.loadBalancerDnsName, {
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
      customHeaders: { 'X-Origin-Verify': originVerify },
      readTimeout: cdk.Duration.seconds(60),
    });

    NagSuppressions.addResourceSuppressions(this.cluster, [
      {
        id: 'AwsSolutions-ECS4',
        reason: 'Container Insights 비용 대신 서비스 로그 · ECS 기본 지표',
      },
    ]);
    NagSuppressions.addResourceSuppressions(alb, [
      { id: 'AwsSolutions-ELB2', reason: '접근 로그 버킷 대신 backend 요청 로그(X-Request-Id)' },
    ]);
  }
}
