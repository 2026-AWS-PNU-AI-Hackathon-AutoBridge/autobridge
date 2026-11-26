import examples from '@contracts/examples.json';
import type { Schema } from '@/types/api';
// Local mock only: deterministic keyword matching, not AI or document extraction.
export function interpretMockRequest(request: string): Schema<'Interpretation'> {
  const result = structuredClone(examples.public.A2.response) as Schema<'Interpretation'>;
  const pool = [...result.wanted, ...result.recommended];
  const text = request
    .toLowerCase()
    .replace(
      /(전압|전류|전력량|전력|역률|주파수)(?:은|는|을|를)?\s*(?:빼고|제외(?:하고|해)?|말고|필요\s*없(?:고|어)?|안\s*쓰고)/g,
      ' ',
    )
    .replace(/(?:no|without|exclude)\s+(?:voltage|current|power|energy|frequency)/g, ' ');
  const energy = /전력량|에너지|\benergy\b|\bkwh\b/.test(text);
  const powerText = text.replace(/전력량|\benergy\b|\bkwh\b|power\s*factor/g, ' ');
  const wanted = new Set<string>();
  if (/전압|\bvolt(?:age)?s?\b/.test(text)) wanted.add('volt_avg');
  if (/전류|\bcurrent\b|\bamps?\b/.test(text)) wanted.add('curr_avg');
  if (/전력|\bpower\b|\bkw\b/.test(powerText)) wanted.add('power_active_total');
  if (energy) wanted.add('energy_active_import');
  if (/역률|power\s*factor|\bpf\b/.test(text)) wanted.add('pf_total');
  if (/주파수|\bfrequency\b|\bfreq\b|\bhz\b/.test(text)) wanted.add('freq');
  if (/(?:모든|전체)\s*(?:값|포인트|항목)|전부\s*(?:연결|연동)/.test(text))
    pool.forEach((p) => wanted.add(p.pointId));
  // 추천 = 계약 예시의 추천(역률 · 주파수) 중 요청에 없는 것. 나머지 후보는 추천하지 않는다
  const suggested = new Set(result.recommended.map((p) => p.pointId));
  result.wanted = pool.filter((p) => wanted.has(p.pointId));
  result.recommended = pool.filter((p) => !wanted.has(p.pointId) && suggested.has(p.pointId));
  // 후보 포인트 전체: 요청 · 추천은 recommended=true(화면이 미리 켬), 그 밖의 후보는 false
  const picked = new Set([...result.wanted, ...result.recommended].map((p) => p.pointId));
  const extra = (result.candidatePoints ?? []).filter(
    (p) => !pool.some((x) => x.pointId === p.pointId),
  );
  result.candidatePoints = [
    ...result.wanted,
    ...result.recommended,
    ...pool.filter((p) => !picked.has(p.pointId)),
    ...extra,
  ].map((p) => ({
    pointId: p.pointId,
    labelKo: p.labelKo,
    unit: p.unit,
    recommended: picked.has(p.pointId),
  }));
  // 질문 전체: AI(interpret.py QUESTIONS)처럼 전압 → 전압 종류, 전력량 → 방향, BMS 이름이 없으면 대상 BMS
  const asked = [...(result.questions ?? [])];
  const volt = asked.find((q) => q.questionId === 'q_volt_kind') ?? result.question;
  const target = asked.find((q) => q.questionId === 'q_target_bms');
  result.questions = [
    ...(wanted.has('volt_avg') && volt ? [volt] : []),
    ...(energy && wanted.has('energy_active_import')
      ? [
          {
            questionId: 'q_energy_dir',
            text: '전력량은 어느 방향을 연결하나요?',
            options: [
              { value: 'import', label: '수전(받는 쪽)' },
              { value: 'export', label: '송전(보내는 쪽)' },
              { value: 'both', label: '둘 다' },
            ],
          },
        ]
      : []),
    ...(target ? [target] : []),
  ];
  result.question = result.questions[0] ?? null;
  return result;
}
