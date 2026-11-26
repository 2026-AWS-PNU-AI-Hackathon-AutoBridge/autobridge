import { CanvasTexture, SRGBColorSpace } from 'three';
import type { Equipment } from '../equipment';
import type { DeviceStatus } from '../types';
import { EQUIPMENT_GLYPH } from './EquipmentIcon';

// 3D 스프라이트용 캔버스 텍스처. 스프라이트는 항상 화면 정면을 보므로 회전해도 아이콘이 그대로 읽힌다.
// - 설비 종류 아이콘: 종류 색 원판 + 흰 그림 (EquipmentIcon과 같은 경로)
// - 상태 배지: 아이콘과 같은 크기의 투명 텍스처 오른쪽 위에 그린다 → 어느 각도에서도 오른쪽 위에 붙어 보인다.
//   경보 = 노란 삼각형 "!", 값 이상 = 빨간 마름모 "!", 통신 끊김 = 회색 원 + 끊긴 고리. 정상은 배지 없음.
// 같은 조합은 한 번만 만든다(테마가 바뀌면 색이 달라 새로 만든다).

const SIZE = 128;
const cache = new Map<string, CanvasTexture>();

function make(key: string, draw: (ctx: CanvasRenderingContext2D) => void): CanvasTexture {
  const hit = cache.get(key);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx);
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  cache.set(key, t);
  return t;
}

function glyph(
  ctx: CanvasRenderingContext2D,
  eq: Equipment,
  cx: number,
  cy: number,
  size: number,
  color: string,
) {
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(size / 16, size / 16);
  ctx.fillStyle = color;
  for (const d of EQUIPMENT_GLYPH[eq]) ctx.fill(new Path2D(d), 'evenodd');
  ctx.restore();
}

/** 설비 종류 아이콘. 아이콘 원판은 텍스처 왼쪽 아래 영역(배지 자리를 비워 둠). */
export function iconTexture(eq: Equipment, fill: string, ring: string): CanvasTexture {
  return make(`icon|${eq}|${fill}|${ring}`, (ctx) => {
    const c = 56;
    const r = 44;
    ctx.beginPath();
    ctx.arc(c, SIZE - c, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = ring;
    ctx.stroke();
    glyph(ctx, eq, c, SIZE - c, 58, '#ffffff');
  });
}

/** 선택·마우스 올림 표시 고리 */
export function haloTexture(color: string): CanvasTexture {
  return make(`halo|${color}`, (ctx) => {
    ctx.beginPath();
    ctx.arc(56, SIZE - 56, 52, 0, Math.PI * 2);
    ctx.lineWidth = 8;
    ctx.strokeStyle = color;
    ctx.stroke();
  });
}

/** 상태 배지 (정상은 null) */
export function badgeTexture(
  status: DeviceStatus,
  colors: { warning: string; fault: string; offline: string; ink: string },
): CanvasTexture | null {
  if (status === 'normal') return null;
  return make(
    `badge|${status}|${colors.warning}|${colors.fault}|${colors.offline}|${colors.ink}`,
    (ctx) => {
      // 배지 크기: 아이콘 원판 오른쪽 위 모서리에 겹쳐 크게 그린다
      const cx = 94;
      const cy = 34;
      const k = 1.3;
      ctx.translate(cx, cy);
      ctx.scale(k, k);
      ctx.translate(-cx, -cy);
      ctx.lineJoin = 'round';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#ffffff';
      if (status === 'warning') {
        ctx.beginPath();
        ctx.moveTo(cx, cy - 25);
        ctx.lineTo(cx + 26, cy + 21);
        ctx.lineTo(cx - 26, cy + 21);
        ctx.closePath();
        ctx.fillStyle = colors.warning;
        ctx.fill();
        ctx.stroke();
        mark(ctx, cx, cy + 4, colors.ink);
      } else if (status === 'fault') {
        ctx.beginPath();
        ctx.moveTo(cx, cy - 26);
        ctx.lineTo(cx + 26, cy);
        ctx.lineTo(cx, cy + 26);
        ctx.lineTo(cx - 26, cy);
        ctx.closePath();
        ctx.fillStyle = colors.fault;
        ctx.fill();
        ctx.stroke();
        mark(ctx, cx, cy, '#ffffff');
      } else {
        // 통신 끊김: 회색 원 + 끊긴 고리 두 개와 사선
        ctx.beginPath();
        ctx.arc(cx, cy, 24, 0, Math.PI * 2);
        ctx.fillStyle = colors.offline;
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(cx - 8, cy + 3, 6, Math.PI * 0.2, Math.PI * 1.8);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx + 8, cy - 3, 6, Math.PI * 1.2, Math.PI * 0.8);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - 12, cy - 14);
        ctx.lineTo(cx + 12, cy + 14);
        ctx.stroke();
      }
    },
  );
}

function mark(ctx: CanvasRenderingContext2D, x: number, y: number, color: string) {
  ctx.fillStyle = color;
  ctx.font = '900 30px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('!', x, y + 1);
}

/** 층 이름표 글자 */
export function labelTexture(text: string, color: string): CanvasTexture {
  return make(`label|${text}|${color}`, (ctx) => {
    ctx.font = "700 46px system-ui, 'Malgun Gothic', sans-serif";
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, SIZE / 2, SIZE / 2);
  });
}
