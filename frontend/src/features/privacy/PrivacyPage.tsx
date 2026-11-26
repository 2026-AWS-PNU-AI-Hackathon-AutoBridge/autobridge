import { Link } from 'react-router';

import styles from './PrivacyPage.module.css';

// 개인정보처리방침 (/privacy). 로그인 없이 열린다 — Google OAuth 동의 화면에 이 주소가 등록되어 있다.
// 받는 정보는 Google OAuth scope openid · email · profile에서 온다 (docs/backend/auth.md).
// 문의 이메일은 Google 동의 화면의 지원 이메일과 같아야 해서 빌드 값(VITE_PRIVACY_CONTACT)으로 받는다.

const EFFECTIVE_DATE = '2026-11-21';
const CONTACT = import.meta.env.VITE_PRIVACY_CONTACT?.trim() || null;

function Contact() {
  if (CONTACT) {
    return <a href={`mailto:${CONTACT}`}>{CONTACT}</a>;
  }
  return <>Google 로그인 동의 화면에 표시된 지원 이메일</>;
}

export default function PrivacyPage() {
  return (
    <main className={styles.page}>
      <article className={styles.doc}>
        <header className={styles.head}>
          <p className={styles.kicker}>AutoBridge</p>
          <h1 tabIndex={-1}>개인정보처리방침</h1>
          <p className={styles.meta}>시행일 {EFFECTIVE_DATE}</p>
        </header>

        <section>
          <h2>1. 수집하는 정보</h2>
          <p>
            Google 계정으로 로그인할 때 Google이 알려 주는{' '}
            <strong>이메일 주소 · 이름 · 프로필 사진</strong>만 받습니다. Google 로그인 권한은{' '}
            <code>openid email profile</code>만 요청합니다.
          </p>
        </section>

        <section>
          <h2>2. 이용 목적</h2>
          <ul>
            <li>로그인과 로그인 상태 확인</li>
            <li>화면 위쪽의 사용자 표시(이름 · 사진)</li>
            <li>설비 연동 승인 · 제어 승인 감사 기록의 작업자 표시</li>
          </ul>
          <p>위 목적 밖으로 쓰지 않으며, 제3자에게 제공하지 않습니다.</p>
        </section>

        <section>
          <h2>3. 보관 장소와 기간</h2>
          <p>
            AWS 서울 리전(ap-northeast-2)의 데이터베이스(DynamoDB <code>autobridge_users</code>)에
            서비스를 운영하는 동안 보관합니다. 운영을 끝내거나 삭제를 요청하면 지웁니다.
          </p>
        </section>

        <section>
          <h2>4. 삭제 요청 · 문의</h2>
          <p>
            정보 삭제나 문의는 <Contact />로 보내 주세요. 받은 뒤 지체 없이 처리합니다.
          </p>
        </section>

        <section lang="en" className={styles.english}>
          <h2>Privacy Policy (English)</h2>
          <p>
            AutoBridge receives only your email address, name and profile picture from Google
            Sign-In (scopes <code>openid email profile</code>). We use them to sign you in, show who
            is signed in, and record who approved integrations or control actions in the audit log.
            We do not use them for any other purpose or share them with third parties. Data is
            stored in AWS Seoul (ap-northeast-2) DynamoDB for the duration of the hackathon and
            deleted at its end or on request. Contact: <Contact />.
          </p>
        </section>

        <p className={styles.back}>
          <Link to="/login">로그인 화면으로</Link>
        </p>
      </article>
    </main>
  );
}
