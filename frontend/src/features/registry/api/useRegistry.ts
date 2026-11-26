import { useQuery } from '@tanstack/react-query';
import { useApiMutation } from '@/shared/api/queries';
import { client, queryKeys, request, writeHeaders } from '@/shared/api/client';
import type { Schema } from '@/types/api';

/** F1 프로파일 목록 */
export function useRegistryList() {
  return useQuery({
    queryKey: queryKeys.registry(),
    queryFn: ({ signal }) => request((s) => client.GET('/v1/registry', { signal: s }), { signal }),
    staleTime: 30_000,
  });
}

/** F2 프로파일 상세. byVersion이면 고른 판(version)의 포인트 목록까지 받는다 */
export function useProfile(
  profileId: string | undefined,
  { byVersion = false, version }: { byVersion?: boolean; version?: number } = {},
) {
  return useQuery({
    queryKey: byVersion
      ? queryKeys.profileVersion(profileId, version)
      : queryKeys.profile(profileId),
    queryFn: ({ signal }) =>
      request(
        (s) =>
          client.GET('/v1/registry/{profileId}', {
            params: { path: { profileId: profileId ?? '' }, query: { version } },
            signal: s,
          }),
        { signal },
      ),
    enabled: !!profileId && (!byVersion || version !== undefined),
    staleTime: 30_000,
  });
}

/** F3 장치 자동 인식(가상 미터 기준) */
export function useIdentify() {
  return useApiMutation(({ body }: { body: Schema<'IdentifyRequest'> }) =>
    request((signal) =>
      client.POST('/v1/devices/identify', { params: { header: writeHeaders() }, body, signal }),
    ),
  );
}

/** F4 등록부 프로파일로 설비 등록(관리자 전용). 성공하면 설비 목록 · 등록부를 다시 불러온다 */
export function useRegisterDevice() {
  return useApiMutation(
    ({ body, key }: { body: Schema<'DeviceCreate'>; key: string }) =>
      request(
        (signal) =>
          client.POST('/v1/devices', { params: { header: writeHeaders(key) }, body, signal }),
        { idempotent: true },
      ),
    [queryKeys.devices(), queryKeys.registry()],
  );
}
