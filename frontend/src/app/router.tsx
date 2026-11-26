import { lazy, Suspense } from 'react';
import { Routes, Route, Link } from 'react-router';
import AppErrorBoundary from './AppErrorBoundary';
import AppLayout from './AppLayout';
import RequireAuth from './RequireAuth';
import { RouteAnnouncer } from './shell/RouteAnnouncer';
import { Loading } from '@/shared/ui';
const Login = lazy(() => import('@/features/auth'));
const Privacy = lazy(() => import('@/features/privacy'));
const Request = lazy(() => import('@/features/request'));
const Progress = lazy(() => import('@/features/progress'));
const Review = lazy(() => import('@/features/review'));
const DevicePlacement = lazy(() => import('@/features/device-placement'));
const Registry = lazy(() => import('@/features/registry'));
// 건물 운영 화면 묶음. 3D · 차트가 커서 따로 불러온다.
const BmsWorkspace = lazy(() => import('./BmsWorkspace'));

export default function AppRoutes() {
  return (
    <>
      {/* 라우트보다 앞에 둔다: 화면 이동 알림 · 문서 제목 · 본문 제목 포커스 */}
      <RouteAnnouncer />
      <AppErrorBoundary>
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/login" element={<Login />} />
            {/* 로그인 없이 열림: Google OAuth 동의 화면에 등록된 개인정보처리방침 */}
            <Route path="/privacy" element={<Privacy />} />
            <Route element={<RequireAuth />}>
              <Route element={<AppLayout />}>
                {/* 하나의 레이아웃 라우트로 묶어 메뉴를 옮겨도 대시보드 상태를 유지한다 */}
                <Route element={<BmsWorkspace />}>
                  <Route index />
                  <Route path="bms" />
                  <Route path="control" />
                  <Route path="tests" />
                  <Route path="agent" />
                  <Route path="agent/:jobId" />
                  <Route path="records" />
                </Route>
                {/* 설비 연동: 요청 → 처리 진행 → 검토 · 승인 → 위치 지정, 설비 등록부 */}
                <Route path="request" element={<Request />} />
                <Route path="jobs" element={<Progress />} />
                <Route path="jobs/:jobId" element={<Progress />} />
                <Route path="jobs/:jobId/review" element={<Review />} />
                <Route path="jobs/:jobId/complete" element={<DevicePlacement />} />
                <Route path="review" element={<Review />} />
                <Route path="registry" element={<Registry />} />
                <Route path="registry/:profileId" element={<Registry />} />
                <Route
                  path="*"
                  element={
                    <div className="ab-content">
                      <header className="ab-pagehead">
                        <h1 tabIndex={-1}>페이지를 찾을 수 없습니다.</h1>
                      </header>
                      <p>주소를 확인하거나 홈에서 원하는 메뉴를 선택해 주세요.</p>
                      <Link className="ab-button primary" to="/">
                        홈으로
                      </Link>
                    </div>
                  }
                />
              </Route>
            </Route>
          </Routes>
        </Suspense>
      </AppErrorBoundary>
    </>
  );
}
