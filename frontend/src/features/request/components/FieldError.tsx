import type { ReactNode } from 'react';
import {
  FIELD_ID,
  errorId,
  invalidProps,
  type FieldErrors,
  type FieldName,
} from '../lib/validation';

/** 칸 아래 오류 문장. 칸의 aria-describedby(invalidProps)가 이 id를 가리킨다 */
export function FieldError({ field, errors }: { field: FieldName; errors: FieldErrors }) {
  const message = errors[field];
  if (!message) return null;
  return (
    <span id={errorId(field)} className="ab-fielderror">
      {message}
    </span>
  );
}

/**
 * 필수 입력칸 하나: 라벨("이름 *") · 입력 · 칸 아래 오류 문장. 오류 문장이 라벨 이름에 섞이지 않도록 라벨은
 * htmlFor로 잇고, 오류는 aria-describedby로 잇는다. 입력 요소는 children 함수가 받은 속성을 그대로 펼친다.
 */
export function RequiredField({
  field,
  label,
  mark = true,
  errors,
  children,
}: {
  field: FieldName;
  label: string;
  /** 라벨에 필수 표시(*)를 붙일지. 통신 방식에 따라서만 필수인 칸은 붙이지 않는다 */
  mark?: boolean;
  errors: FieldErrors;
  children: (props: ReturnType<typeof requiredProps>) => ReactNode;
}) {
  return (
    <div>
      <label htmlFor={FIELD_ID[field]}>
        {label}
        {mark ? ' *' : ''}
      </label>
      {children(requiredProps(field, errors))}
      <FieldError field={field} errors={errors} />
    </div>
  );
}

/** 필수 칸 입력 요소에 줄 속성(id · required · aria-required · 오류 연결) */
export function requiredProps(field: FieldName, errors: FieldErrors) {
  return {
    id: FIELD_ID[field],
    required: true,
    'aria-required': true,
    ...invalidProps(field, errors),
  } as const;
}
