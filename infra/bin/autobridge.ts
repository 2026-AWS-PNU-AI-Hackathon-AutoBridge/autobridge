#!/usr/bin/env node
// CDK 앱 진입점 — 스택 목록 · 의존은 lib/app.ts (docs/infra/README.md "스택")
import * as cdk from 'aws-cdk-lib';
import { buildApp } from '../lib/app';
import { REGION } from '../lib/config/env';

// 자격 증명 없이도 합성되도록 계정은 있을 때만 쓰고, 리전은 서울 고정
buildApp(new cdk.App(), { account: process.env.CDK_DEFAULT_ACCOUNT, region: REGION });
