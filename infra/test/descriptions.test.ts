import * as cdk from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { built } from './app';

const { all: stacks } = built;

/** 자원 Properties 안의 설명 칸(어느 깊이든)을 [자원 종류, 값]으로 — 값이 글자인 것만 (토큰 · Fn::Join 제외) */
const DESCRIPTION_KEYS = ['Description', 'GroupDescription', 'AlarmDescription', 'Comment'];
const descriptions = (s: cdk.Stack) => {
  const found: [string, string][] = [];
  const walk = (type: string, o: unknown): void => {
    if (Array.isArray(o)) o.forEach((v) => walk(type, v));
    else if (o && typeof o === 'object') {
      for (const [k, v] of Object.entries(o)) {
        if (DESCRIPTION_KEYS.includes(k) && typeof v === 'string') found.push([type, v]);
        else walk(type, v);
      }
    }
  };
  const json = Template.fromStack(s).toJSON();
  for (const r of Object.values(json.Resources ?? {}) as { Type: string; Properties?: unknown }[]) {
    walk(r.Type, r.Properties);
  }
  walk('Outputs', json.Outputs); // 스택 출력 설명도 CloudFormation이 ASCII 밖 글자를 ????로 저장함
  return found;
};
// AWS가 설명 칸의 글자를 제한함 — IAM은 Latin-1, 보안 그룹은 아래 글자만. 한글 · 화살표 · 가운뎃점은 배포 때에야 실패하므로 여기서 막음
test.each(stacks.map((s) => [s.stackName, s]))(
  '%s — 설명 칸은 ASCII 인쇄 문자만, 보안 그룹은 EC2 허용 글자만',
  (_, s) => {
    for (const [type, v] of descriptions(s)) {
      expect([type, v]).toEqual([type, expect.stringMatching(/^[\x20-\x7e]*$/)]);
      if (type.startsWith('AWS::EC2::SecurityGroup')) {
        expect([type, v]).toEqual([
          type,
          expect.stringMatching(/^[a-zA-Z0-9. _\-:/()#,@[\]+=&;{}!$*]{0,255}$/),
        ]);
      }
    }
    const groupNames = Object.values(
      Template.fromStack(s).findResources('AWS::EC2::SecurityGroup'),
    ).map((r) => r.Properties.GroupName);
    groupNames.forEach((g) => expect(g).not.toMatch(/^sg-/));
  },
);
