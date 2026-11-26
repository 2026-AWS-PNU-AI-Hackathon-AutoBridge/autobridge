import * as cdk from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { AgentStack } from './stacks/agent';
import { AiServicesStack } from './stacks/ai-services';
import { BackendStack } from './stacks/backend';
import { BootstrapStack } from './stacks/bootstrap';
import { ComputeStack } from './stacks/compute';
import { DataStack } from './stacks/data';
import { EdgeStack } from './stacks/edge';
import { IotStack } from './stacks/iot';
import { NetworkStack } from './stacks/network';
import { OpsStack } from './stacks/ops';
import { PipelineStack } from './stacks/pipeline';
import { WebStack } from './stacks/web';

/**
 * 스택 12개와 그 사이 의존을 한 곳에서 만든다 — CDK 앱(bin/autobridge.ts)과 시험(test/app.ts)이 같은 그림을 씀.
 * 스택 목록 · 의존은 docs/infra/README.md "스택"
 */
export function buildApp(app: cdk.App, env: cdk.Environment) {
  const bootstrap = new BootstrapStack(app, 'AutoBridge-Bootstrap', { env });
  const network = new NetworkStack(app, 'AutoBridge-Network', { env });
  const data = new DataStack(app, 'AutoBridge-Data', { env });
  const compute = new ComputeStack(app, 'AutoBridge-Compute', { env, network });
  const web = new WebStack(app, 'AutoBridge-Web', { env, api: compute.apiOrigin });
  // 입구 — Bootstrap Elastic IP 연결 · Caddy가 Web의 CloudFront 주소로 보냄
  const edge = new EdgeStack(app, 'AutoBridge-Edge', {
    env,
    network,
    edgeIp: bootstrap.edgeIp,
    cfDomain: web.distribution.distributionDomainName,
  });
  const iot = new IotStack(app, 'AutoBridge-IoT', { env });
  iot.addStackDependency(data); // 규칙이 autobridge_telemetry에 씀
  // 앱 스택 — 이미지 태그는 cdk 컨텍스트 tag:<서비스> (scripts/image-tags.sh), 테이블 · 버킷은 이름으로,
  // 비밀은 Bootstrap 객체로(전체 ARN — 스택 간 참조라 Bootstrap에 Export가 생김)
  const apps = { env, network, compute, iotEndpoint: iot.endpoint, secrets: bootstrap.secrets };
  const agent = new AgentStack(app, 'AutoBridge-Agent', { env });
  const runtimes = agent.runtimeArns;
  const pipeline = new PipelineStack(app, 'AutoBridge-Pipeline', { env, runtimes });
  const backend = new BackendStack(app, 'AutoBridge-Backend', apps);
  const aiServices = new AiServicesStack(app, 'AutoBridge-AiServices', { ...apps, runtimes });
  for (const s of [backend, aiServices, pipeline, agent]) {
    s.addStackDependency(data);
  }
  // Ops는 마지막 — 경보 Lambda(autobridge-alert:live) · 상태 머신을 이름으로 참조
  const ops = new OpsStack(app, 'AutoBridge-Ops', { env });
  ops.addStackDependency(pipeline);

  cdk.Tags.of(app).add('project', 'autobridge');
  cdk.Aspects.of(app).add(new AwsSolutionsChecks({ verbose: true })); // 오류 수준이면 cdk synth 실패

  const stacks = {
    bootstrap,
    network,
    data,
    compute,
    web,
    edge,
    iot,
    agent,
    pipeline,
    backend,
    aiServices,
    ops,
  };
  return { ...stacks, all: Object.values(stacks) };
}
