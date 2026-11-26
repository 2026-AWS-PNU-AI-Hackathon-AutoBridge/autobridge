# infra

AutoBridge를 AWS 서울 리전에 올리는 AWS CDK(TypeScript) 앱이다. 네트워크 · 입구 · 저장소 · 앱 실행 환경 · 경보 · GitHub 배포 역할을 스택 12개로 만든다. 배포는 CI가 하므로 평소 개발에는 AWS 자격 증명이 필요 없다.

## 검사

준비: Node(`.nvmrc`) · npm · uv(계약 검사)

```bash
npm ci
npm run typecheck && npm run lint     # 타입 · lint(eslint + prettier --check)
npm run format                        # 형식 맞추기 (prettier --write · eslint --fix)
npx cdk synth --quiet                 # 합성 + cdk-nag (자격 증명 없이)
npx jest                              # 스택 시험
uv run --no-project --with-requirements requirements-contract.txt python scripts/validate_contracts.py   # 계약 예시 · 테이블 정의
npx redocly lint ../docs/contracts/openapi.public.json ../docs/contracts/openapi.internal.json           # 계약 lint
```

레포 최상위의 `scripts/check.sh infra`가 위 명령을 모두 돌린다.

## 문서

스택 구성 · 첫 배포 · CI/CD · 설정 값 · 운영은 [`docs/infra/`](../docs/infra/README.md)에 있다.
