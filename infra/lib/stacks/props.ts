import * as cdk from 'aws-cdk-lib';
import type { BootstrapSecrets } from '../constructs/service';
import type { ComputeStack } from './compute';
import type { NetworkStack } from './network';

/** ECS 앱 스택(Backend · AiServices) 공통 입력 */
export interface AppStackProps extends cdk.StackProps {
  readonly network: NetworkStack;
  readonly compute: ComputeStack;
  /** IoT 스택의 데이터 끝점 — AUTOBRIDGE_IOT_ENDPOINT */
  readonly iotEndpoint: string;
  /** Bootstrap 스택의 비밀 (전체 ARN으로 참조 — 스택 간 참조) */
  readonly secrets: BootstrapSecrets;
}
