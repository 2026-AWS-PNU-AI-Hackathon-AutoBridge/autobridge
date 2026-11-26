# 시험 자료

| 파일 | 내용 |
|---|---|
| `gimac_p5_6.json` | LS ELECTRIC GIMAC1000 Modbus Map(KO, V4.4) 5~6쪽에서 뽑은 쪽 글자. 표 읽기 · 규칙 검사 시험의 입력이다. |
| `profile_gimac1000.json` | 같은 매뉴얼로 만든 확정 프로파일. 포인트마다 근거 줄(`evidence.text`)을 담는다. 검증 · 수리 · 게이트웨이 · 데모 설비 시드가 쓴다. |
| `gold_gimac1000.csv` | 같은 매뉴얼의 표준 포인트 정답표(주소 · 자료형 · 워드 순서 · 배율). |
| `bacnet_objects.csv` | 산출물 BACnet 객체 목록 비교용 기대값. |

GIMAC1000 관련 파일의 출처는 LS ELECTRIC이 공개한 *GIMAC1000 Modbus Map (KO) V4.4, 2024-02*다. 매뉴얼 원문(PDF)은 레포에 넣지 않으며, 위 파일은 시험에 필요한 부분만 담는다. 저작권은 LS ELECTRIC에 있다.
