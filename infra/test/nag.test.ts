import { Annotations, Match } from 'aws-cdk-lib/assertions';
import { app, built } from './app';

const { all: stacks } = built;
app.synth(); // cdk-nag 결과(Annotations)를 채움

test.each(stacks.map((s) => [s.stackName, s]))('%s — cdk-nag AwsSolutions 오류 없음', (_, s) => {
  Annotations.fromStack(s).hasNoError('*', Match.stringLikeRegexp('AwsSolutions-.*'));
});
