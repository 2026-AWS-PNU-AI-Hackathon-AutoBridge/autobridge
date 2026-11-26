import { Link } from 'react-router';
import { Notice } from './index';
export default function IntegrationEmptyState({
  stage,
  next = 'request',
}: {
  stage: 'progress' | 'review';
  next?: 'request' | 'progress' | 'review';
}) {
  const title =
    next === 'review'
      ? '처리는 끝났고, 검토를 기다리고 있어요'
      : next === 'progress'
        ? '연동 요청을 처리하고 있어요'
        : stage === 'progress'
          ? '진행 중인 연동 요청이 없어요'
          : '검토할 연동 요청이 없어요';
  return (
    <section className="ab-card" aria-label="연동 작업 안내">
      <p className="ab-kicker">INTEGRATION WORKFLOW</p>
      <h2>{title}</h2>
      <Notice>
        {next === 'review'
          ? '처리가 완료된 설비는 검토·승인 화면에서 이어서 확인해 주세요.'
          : next === 'progress'
            ? '매뉴얼 처리와 가상 시험이 끝나면 검토·승인 화면에서 확인할 수 있어요.'
            : '연동 요청을 먼저 시작해 주세요. 처리 진행과 검토·승인은 진행 중인 연동 요청이 있을 때 해당 단계의 작업을 보여 줍니다.'}
      </Notice>
      <div className="ab-actions">
        <Link
          className="ab-button primary"
          to={next === 'review' ? '/review' : next === 'progress' ? '/jobs' : '/request'}
        >
          {next === 'review'
            ? '검토 · 승인으로 →'
            : next === 'progress'
              ? '처리 진행 보기 →'
              : '연동 요청 시작 →'}
        </Link>
        {next !== 'request' && (
          <Link className="ab-button" to="/request">
            새 연동 요청
          </Link>
        )}
      </div>
    </section>
  );
}
