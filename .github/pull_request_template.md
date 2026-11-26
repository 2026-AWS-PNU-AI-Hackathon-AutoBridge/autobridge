<!-- 대상 develop · 제목: type(area): 설명   (예: feat(frontend): 연동 요청 업로드 — area는 frontend · backend · ai · infra)
     릴리스 PR(develop → main)은 제목 release: <요약>, 본문은 포함된 PR 목록 -->
## 요약
<!-- 무엇을 왜 — 한두 줄 -->

## 관련 이슈
Closes #
<!-- 400줄이 넘어 나눠 처리하는 중간 PR이면 Closes 대신 Refs # -->

## 변경 내용
-

## 확인 방법
<!-- 시험 이름 · 로컬 통합(compose) 시나리오 · 화면이면 스크린샷 -->

## API 계약 (contract 라벨 이슈만)
| API · 메시지 | 결과 |
|---|---|
| A4 POST /api/v1/jobs | 규약 맞음 |

## 배포 영향
- [ ] 없음
- [ ] 새 환경 변수 · 비밀 · SSM 값 (infra/ 같은 PR 또는 이슈:)
- [ ] 테이블 · 버킷 · IAM 변경 (security-change 라벨)
- [ ] 계약 변경(docs/contracts/) → contract-change 이슈:

## 되돌리는 법
<!-- 보통 "이 PR을 revert". 데이터 · 설정 변경이 있으면 따로 적기 -->

## 확인
- [ ] CI `ci` 통과 (형식 · 시험 · 계약 · 보안)
- [ ] 계약에 없는 칸 · 경로를 만들지 않음
- [ ] 비밀 · 키 · 계정 번호 없음
- [ ] 동작 · 설계가 바뀌었으면 같은 PR에서 `docs/`의 해당 부분 문서를 고침
- [ ] `DEPLOY_FREEZE=true` 기간이면 예외 조건에 해당하고 팀 채널에 알림
