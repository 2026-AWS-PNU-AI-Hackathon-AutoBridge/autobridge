# 인증 · 세션 · CSRF

backend는 Google 로그인(OIDC)으로 사람을 확인하고, 서버 세션 없이 서명한 쿠키로 로그인 상태를 유지한다. 코드는 `backend/src/main/java/io/autobridge/api/auth/`.

| 클래스 | 하는 일 |
|---|---|
| `SecurityConfig` | 보안 체인 · 경로별 권한 · Google 로그인 성공/실패 처리 |
| `AccessPolicy` | 이메일 → 역할(admin · member · 거절) |
| `SessionCodec` | `AB_SESSION` 토큰 발급 · 검증 (HMAC-SHA256) |
| `SessionFilter` | 요청마다 세션 확인 · 역할 다시 결정 · `sessionVersion` 비교 |
| `CookieAuthorizationRequestRepository` | 로그인 시작 정보(state · nonce · PKCE)를 서명 쿠키 `AB_OAUTH2`에 보관 |
| `CsrfCookieFilter` | double-submit CSRF |
| `UserRepository` | `autobridge_users` 가입 · 마지막 로그인 · `sessionVersion` |
| `AuthController` | G1 `/v1/me` · G2 `/v1/auth/logout` · (local) 개발용 로그인 |

## 로그인 흐름

```text
브라우저 ─GET /api/oauth2/authorization/google─▶ backend ─302─▶ Google
                                     (AB_OAUTH2 쿠키: state · nonce · PKCE, 5분)
Google ─302─▶ GET /api/login/oauth2/code/google ─▶ backend
          state 확인 → ID 토큰 검증 → 이메일 검증 · 허용 목록 → autobridge_users 가입/갱신
          → Set-Cookie: AB_SESSION → 302 /
```

| 단계 | 경로 | 하는 일 |
|---|---|---|
| 로그인 시작 | `GET /api/oauth2/authorization/google` | 요청 수 제한(IP) → state · nonce · PKCE를 `AB_OAUTH2` 쿠키에 두고 Google로 302 |
| 콜백 | `GET /api/login/oauth2/code/google` | 쿠키의 state와 비교 → Google 토큰 검증 → 이메일 검증 · 허용 목록 → 가입 또는 갱신 → `AB_SESSION` 발급 → `/`로 302 |
| 모든 API | — | `AB_SESSION` 서명 · 만료 확인 → 지금 허용 목록으로 역할 결정 → `sessionVersion` 비교 |

- OIDC 범위: `openid email profile`. 콜백 주소는 `${AUTOBRIDGE_PUBLIC_URL}/api/login/oauth2/code/google`이며 Google OAuth 클라이언트에 같은 주소를 등록해야 한다.
- 로그인 시작 정보를 서버 세션이 아니라 쿠키에 두므로 콜백이 다른 서버 인스턴스로 가도 되고 `JSESSIONID`가 생기지 않는다.
- 첫 로그인이 가입이다. `autobridge_users`(키 `googleSub`)에 `attribute_not_exists` 조건으로 만들고, 다음부터는 `lastLoginAt` · `email` · `name` · `role` · `pictureUrl`만 고친다.

| 로그인 결과 | 돌려보내는 주소 |
|---|---|
| 성공 | `/` |
| 이메일 미검증 계정 | `/login?error=email_unverified` |
| 허용 목록 밖 | `/login?error=not_allowed` |
| 그 밖의 실패(쿠키 만료 · state 불일치 등) | `/login?error=login_failed` |

## 화면 연결

화면(또는 다른 브라우저 앱)을 backend에 붙일 때 지켜야 하는 전제다.

| 항목 | 규칙 |
|---|---|
| 같은 출처 | backend에는 CORS 설정이 없다. 화면은 자기 출처의 `/api` 경로를 backend로 넘기는 프록시(운영은 공개 입구, 로컬은 화면 개발 서버 프록시)를 거쳐 부른다. 다른 출처에서 바로 부르면 브라우저가 막는다 |
| 로그인 시작 | `fetch`가 아니라 페이지 이동이다 — `window.location.href = "/api/oauth2/authorization/google"`. Google 화면으로 302가 이어지므로 `fetch`로는 끝나지 않는다 |
| 로그인 뒤 | 성공하면 늘 `/`로 돌아온다(원래 보던 화면으로 돌아가지 않음) |
| 로그인 확인 | API가 401 `UNAUTHENTICATED`를 주면 `/login`으로 보낸다. backend는 리다이렉트하지 않는다 |
| 로그인 실패 | `/login?error=…`의 값은 `email_unverified` · `not_allowed` · `login_failed` 셋이다([로그인 결과](#로그인-흐름)) |
| 쓰기 요청 | `XSRF-TOKEN` 쿠키 값을 `X-XSRF-TOKEN` 헤더로 붙인다([CSRF](#csrf)). 403이면 [대처](conventions.md#403-forbidden-대처)대로 한 번만 다시 시도한다 |
| 로컬 (dev 모드) | 개발용 로그인(`POST /api/v1/auth/dev-login`)만 있다. `/api/oauth2/authorization/google`은 404다([개발용 로그인](#개발용-로그인-local-프로필만)) |

## 역할

| 조건 | 역할 |
|---|---|
| 이메일이 `AUTOBRIDGE_ADMIN_EMAILS`에 있음 | `admin` |
| 이메일이 `AUTOBRIDGE_ALLOWED_EMAILS`에 있음, 또는 `@` 뒤가 `AUTOBRIDGE_ALLOWED_DOMAINS`에 있음 | `member` |
| 그 밖 | 로그인 거절 |

- 목록은 쉼표 · 공백 · 줄바꿈으로 나누고 대소문자를 가리지 않는다. 빈 토큰은 버린다(값 `,`는 빈 목록). 도메인 앞의 `@`는 떼고 비교하며, 하위 도메인은 따로 적어야 한다.
- 허용 이메일 · 도메인이 둘 다 비면 관리자만 들어온다.
- 역할은 토큰에 박힌 값이 아니라 **요청마다 지금 설정으로 다시 정한다**. 목록에서 빼면 다음 요청부터 401이다.

### 관리자 전용 API

| API | 경로 |
|---|---|
| B3 승인 | `POST /api/v1/jobs/{jobId}/approve` |
| E4 제어 결정 | `POST /api/v1/control-requests/{requestId}/decision` |
| F4 등록부로 연결 | `POST /api/v1/devices` |

member가 부르면 403 `FORBIDDEN`이다. 나머지 API는 로그인한 사용자면 역할과 상관없이 부를 수 있다.

## 세션 쿠키 `AB_SESSION`

| 속성 | 값 |
|---|---|
| 내용 | userId · role · email · googleSub · sessionVersion · 만료 시각 |
| 서명 | `base64url(내용).base64url(HMAC-SHA256)`, 키 `AUTOBRIDGE_SESSION_KEY`(32자 미만이면 시작 실패) |
| 수명 | 8시간 |
| 쿠키 속성 | `HttpOnly` · `Secure` · `SameSite=Lax` · `Path=/` |

- 서버에 세션을 두지 않으므로 인스턴스 수와 상관없이 동작한다.
- 로그인 전 요청은 리다이렉트하지 않고 401 `UNAUTHENTICATED` Problem을 준다. 화면이 로그인 페이지로 보낸다.
- 키를 바꾸면 모든 세션과 로그인 시작 쿠키가 무효가 된다.

### 로그아웃 · 회수

G2 `POST /api/v1/auth/logout`은 `AB_SESSION`을 지우고(`Max-Age=0`) `autobridge_users.sessionVersion`을 1 올린다. 버전이 다른 세션은 받지 않으므로 그 계정의 다른 브라우저 세션도 함께 끝난다.

- 각 서버 인스턴스는 계정의 `sessionVersion`을 30초 동안 기억한다. 로그아웃을 처리한 인스턴스는 바로 막고, 다른 인스턴스에서는 최대 30초 동안 옛 세션이 살아 있을 수 있다.
- `sessionVersion`을 읽지 못하면 마지막으로 읽은 값으로 판단한다(한 번도 읽지 못했으면 거절).

## CSRF

double-submit 방식이다.

1. 모든 응답에서 `XSRF-TOKEN` 쿠키가 없으면 새로 준다(`Path=/`, `SameSite=Lax`, JS가 읽을 수 있게 `HttpOnly` 아님).
2. GET · HEAD · OPTIONS 밖의 요청은 `X-XSRF-TOKEN` 헤더가 쿠키 값과 같아야 한다.
3. 다르거나 없으면 403 `FORBIDDEN`. 인증보다 먼저 검사하므로 로그인 여부와 상관없다.
4. 권한 없음 · 입구 비밀 불일치도 같은 403 `FORBIDDEN`이라 `detail`로 나누지 않는다. 쓰기 요청이 403이면 GET 한 번으로 `XSRF-TOKEN`을 다시 받고 한 번만 다시 보낸다([403 대처](conventions.md#403-forbidden-대처)).

```bash
# 1) 아무 GET으로 XSRF-TOKEN 쿠키를 받는다 (로그인 전이면 401이어도 쿠키는 온다)
curl -s -c cookies.txt http://localhost:8080/api/v1/me
XSRF=$(awk '$6=="XSRF-TOKEN"{print $7}' cookies.txt)

# 2) 쓰기 요청에 같은 값을 헤더로
curl -s -b cookies.txt -c cookies.txt -X POST http://localhost:8080/api/v1/auth/logout \
  -H "X-XSRF-TOKEN: $XSRF"
```

## G1 · G2

| ID | 메서드 · 경로 | 응답 |
|---|---|---|
| G1 | `GET /api/v1/me` | 200 `Me` — 로그인 전 401 `UNAUTHENTICATED` |
| G2 | `POST /api/v1/auth/logout` | 204 — 로그인 전 401 |

G1 응답의 `role`은 저장된 값이 아니라 지금 허용 목록으로 정한 값이다.

```json
{
  "userId": "usr_01JD3Z0A2B3C4D5E6F7G8H9J0K",
  "email": "admin@example.com",
  "name": "Admin",
  "pictureUrl": null,
  "role": "admin",
  "createdAt": "2026-11-21T01:00:00Z"
}
```

## 개발용 로그인 (local 프로필만)

계약 밖의 API다. `local` 프로필 + `AUTOBRIDGE_AUTH_MODE=dev`일 때만 있고, `aws` 프로필에는 경로 자체가 없다.

| 항목 | 내용 |
|---|---|
| 경로 | `POST /api/v1/auth/dev-login` |
| 본문 | `{"role": "admin"}` 또는 `{"role": "member"}` (없으면 admin) |
| 결과 | 고정 사용자 `usr_dev`(admin) · `usr_dev_member`(member)의 `AB_SESSION`(`Secure` 없음) · 응답 `{userId, role}` |
| G1 | `dev@localhost` · `member@localhost` 고정 정보 |

```bash
curl -s -c cookies.txt http://localhost:8080/api/v1/me >/dev/null
XSRF=$(awk '$6=="XSRF-TOKEN"{print $7}' cookies.txt)
curl -s -b cookies.txt -c cookies.txt -X POST http://localhost:8080/api/v1/auth/dev-login \
  -H "X-XSRF-TOKEN: $XSRF" -H "Content-Type: application/json" -d '{"role":"admin"}'
curl -s -b cookies.txt http://localhost:8080/api/v1/me
```

- CSRF 검사는 그대로다. 요청 수 제한(로그인 한도)도 같이 걸린다(local 기본은 제한 꺼짐).
- google 모드에서는 개발용 세션 쿠키를 받지 않는다(googleSub 없는 세션 거절).

## 시험

| 시험 | 확인하는 것 |
|---|---|
| `SessionAccessTest` | 허용 목록 · 요청마다 역할 재결정 · `sessionVersion` 회수 · 개발용 세션 거절 · 로그인 시작 쿠키 왕복(변조 · state 불일치) |
| `SessionCodecTest` | 자기 토큰은 받고 변조 토큰 · 짧은 키는 거절 |
| `CsrfCookieFilterTest` | 쿠키 발급 · 헤더 비교 |
| `AuthControllerTest` | 개발용 로그인 · G1 역할 · G2 회수 |
| `AwsProfileTest` | aws에서 개발용 로그인 없음, 로그인 시작이 `JSESSIONID` 없이 `AB_OAUTH2` 쿠키로 |
| `HttpBehaviorTest` | member의 관리자 API 403, 로그인 요청 수 제한 |
