/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** API 서버 주소(계약 servers.url). 기본 /api */
  readonly VITE_API_BASE?: string;
  /** 개인정보처리방침의 문의 이메일(Google OAuth 동의 화면의 지원 이메일과 같게) */
  readonly VITE_PRIVACY_CONTACT?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
