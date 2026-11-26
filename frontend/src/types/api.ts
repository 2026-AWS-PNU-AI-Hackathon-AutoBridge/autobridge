import type { components } from './schema';
type Schemas = components['schemas'];
export type Job = Schemas['Job'];
export type JobCreate = Schemas['JobCreate'];
export type JobList = Schemas['JobList'];
export type Point = Job['points'][number];
export type Problem = Schemas['Problem'];
export type Me = Schemas['Me'];
export type DeviceList = Schemas['DeviceList'];
export type NotificationList = Schemas['NotificationList'];
/** 계약이 따로 이름을 붙이지 않은 하위 객체 */
type Parts = {
  Point: Point;
  Device: DeviceList['items'][number];
  Connection: JobCreate['connection'];
  Question: NonNullable<Schemas['Interpretation']['question']>;
  Alarms: Schemas['Reading']['alarms'];
  /** B2 changes(계약 1.8.1). 계약에서는 네 칸이 모두 선택이지만 화면은 항상 네 칸을 다 보낸다(값이 없으면 null) */
  ReviewChanges: Required<NonNullable<Schemas['ReviewRequest']['changes']>>;
  /** 계약은 칸 정의 없는 객체 — E1 대화 작업의 결과 */
  ChatResult: {
    answer: string;
    evidence: Point['evidence'][];
    agent: string;
    createdRequestId: string | null;
  };
};
type All = Schemas & Parts;
export type Schema<K extends keyof All> = All[K];
