import { Edges, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SpriteMaterial } from 'three';
import { shortFloorLabel } from '../building-config';
import { EQUIPMENT_LABEL, equipmentOf, type Equipment } from '../equipment';
import { FLOOR_LAYOUTS, SHAFTS, placeDevices, savedSpot } from '../floor-layouts';
import { useCssColors } from '../hooks/useCssColors';
import type { DeviceStatus, DeviceSummary, FloorConfig } from '../types';
import { badgeTexture, haloTexture, iconTexture, labelTexture } from './building3d-textures';
import styles from './Building3D.module.css';
import { STATUS_LABEL, worstStatus } from './status';

// BMS: React Three Fiber로 그린 건물(B1 · 1F~5F). 층 판과 설비 아이콘을 누를 수 있고 마우스로 돌려 볼 수 있다.
// 설비는 세 가지를 겹쳐 그린다.
//   1) 바닥 표시: 2D 도면과 같은 상태 모양(정상 ● 구 / 경보 ▲ 원뿔 / 통신 끊김 ○ 고리 / 값 이상 ◆ 팔면체) — 도면 좌표의 실제 위치
//   2) 설비 종류 아이콘: 항상 정면을 보는 스프라이트(전기 번개 · 팬 · 펌프 · 배터리 · 발전기), 종류마다 같은 색
//   3) 상태 배지: 아이콘 오른쪽 위(경보 ▲! · 값 이상 ◆! · 통신 끊김 끊긴 고리). 색 하나로만 구분하지 않는다.
// 키보드·화면 낭독기 사용자는 옆의 층 목록 버튼(BuildingFloors)으로 같은 동작을 한다.
// 도면 좌표는 floor-layouts.ts의 예시 배치(0~100)를 그대로 쓴다. 실제 도면이 아니다.
// 렌더링은 필요할 때만(frameloop="demand") 한다. 경보 깜박임은 0.6초 타이머로만 다시 그린다.

/** 건물 크기 (장면 단위) */
const W = 6;
const D = 3.6;
const FH = 1;
/** 층 사이 간격. 벌려 놓아야 아래층 설비가 보인다. */
const STEP = 1.45;
const SLAB = 0.08;
/** 설비 아이콘 크기 (지하 대형 설비는 더 크게) */
const ICON = 0.9;
const ICON_BASEMENT = 1.12;
/** 카메라 방향 (오른쪽 위 앞에서 내려다봄) */
const VIEW_DIR = normalize([0.62, 0.42, 0.66]);
const FOV = 40;

const COLOR_KEYS = [
  'bms-normal',
  'bms-warning',
  'bms-offline',
  'bms-fault',
  'bms-accent',
  'bms-text',
  'bms-panel',
  'iso-top',
  'iso-top-selected',
  'iso-edge',
  'iso-ground',
  'iso-right',
  'bms-eq-electric',
  'bms-duct',
  'bms-eq-pump',
  'bms-eq-battery',
  'bms-eq-generator',
] as const;
type ColorKey = (typeof COLOR_KEYS)[number];

const FALLBACK: Record<ColorKey, string> = {
  'bms-normal': '#4fd18b',
  'bms-warning': '#f5c451',
  'bms-offline': '#8d9aad',
  'bms-fault': '#ff6b6b',
  'bms-accent': '#61d7e6',
  'bms-text': '#e8eef7',
  'bms-panel': '#0f1a2b',
  'iso-top': '#1a2d47',
  'iso-top-selected': '#1f4560',
  'iso-edge': '#2a425f',
  'iso-ground': '#050b15',
  'iso-right': '#0f1d31',
  'bms-eq-electric': '#e67700',
  'bms-duct': '#0c8599',
  'bms-eq-pump': '#1971c2',
  'bms-eq-battery': '#6741d9',
  'bms-eq-generator': '#8d5524',
};

type Props = {
  floors: readonly FloorConfig[];
  devices: readonly DeviceSummary[];
  selectedFloorId: string | null;
  selectedDeviceId?: string | null;
  onSelectFloor: (floorId: string) => void;
  onSelectDevice?: (deviceId: string) => void;
  /** 크게 보기 창 안에서 쓸 때 */
  large?: boolean;
};

function normalize(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** 도면 좌표(0~100) → 장면 좌표 */
function toScene(x: number, y: number): [number, number] {
  return [(x / 100 - 0.5) * W * 0.92, (y / 100 - 0.5) * D * 0.92];
}

/**
 * 층 평면(FloorPlan)과 같은 자리(placeDevices): 서버에 저장된 위치(C1 location)가 먼저다.
 * 빈 자리도 모자라면 층 앞쪽에 한 줄로 놓는다.
 */
function devicePositions(
  floorId: string,
  list: readonly DeviceSummary[],
): Map<string, [number, number]> {
  const byId = new Map(list.map((d) => [d.id, d]));
  const spots = placeDevices(
    FLOOR_LAYOUTS[floorId],
    list.map((d) => d.id),
    (id) => savedSpot(byId.get(id), floorId),
  );
  const out = new Map<string, [number, number]>();
  let spare = 0;
  for (const d of list) {
    const p = spots.get(d.id);
    if (p) out.set(d.id, toScene(p.x, p.y));
    else {
      out.set(d.id, toScene(10 + spare * 14, 94));
      spare += 1;
    }
  }
  return out;
}

/** 깜박임 박자. 경보가 있고 움직임 줄이기가 꺼져 있을 때만 0.6초마다 다시 그린다. */
function BlinkClock({ on, blinkRef }: { on: boolean; blinkRef: { current: boolean } }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (!on) {
      blinkRef.current = true;
      invalidate();
      return;
    }
    const timer = setInterval(() => {
      blinkRef.current = !blinkRef.current;
      invalidate();
    }, 600);
    return () => clearInterval(timer);
  }, [on, blinkRef, invalidate]);
  return null;
}

/** 층 수와 화면 비율에 맞춰 건물 전체가 들어오는 카메라 거리 */
function frameDistance(height: number, width: number, h: number): number {
  const aspect = width / Math.max(1, h);
  const vHalf = (FOV * Math.PI) / 360;
  const hHalf = Math.atan(Math.tan(vHalf) * aspect);
  const radius = Math.hypot(W / 2 + 0.9, height / 2 + 0.4, D / 2 + 0.9);
  return (radius / Math.sin(Math.min(vHalf, hHalf))) * 1.02;
}

/** 카메라 자동 배치 + 회전·확대. 캔버스 크기나 층 수가 바뀔 때만 다시 맞춘다. */
function CameraRig({ height, damping }: { height: number; damping: boolean }) {
  const { camera, size, invalidate } = useThree();
  const dist = frameDistance(height, size.width, size.height);
  useEffect(() => {
    camera.position.set(VIEW_DIR[0] * dist, VIEW_DIR[1] * dist, VIEW_DIR[2] * dist);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, dist, invalidate]);
  return (
    <OrbitControls
      makeDefault
      target={[0, 0, 0]}
      enablePan={false}
      minDistance={dist * 0.3}
      maxDistance={dist * 1.6}
      maxPolarAngle={Math.PI / 1.9}
      enableDamping={damping}
    />
  );
}

function StatusMarker({ status, color }: { status: DeviceStatus; color: string }) {
  const material = (
    <meshStandardMaterial
      color={color}
      emissive={color}
      emissiveIntensity={0.55}
      roughness={0.35}
    />
  );
  switch (status) {
    case 'warning':
      return (
        <mesh>
          <coneGeometry args={[0.13, 0.26, 3]} />
          {material}
        </mesh>
      );
    case 'offline':
      return (
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.1, 0.035, 8, 20]} />
          {material}
        </mesh>
      );
    case 'fault':
      return (
        <mesh>
          <octahedronGeometry args={[0.14]} />
          {material}
        </mesh>
      );
    default:
      return (
        <mesh>
          <sphereGeometry args={[0.1, 16, 12]} />
          {material}
        </mesh>
      );
  }
}

type DotColors = {
  status: string;
  equipment: string;
  ring: string;
  accent: string;
  warning: string;
  fault: string;
  offline: string;
  ink: string;
};

function DeviceDot({
  device,
  equipment,
  position,
  colors,
  iconSize,
  selected,
  floorSelected,
  blinkRef,
  onSelect,
  onHover,
}: {
  device: DeviceSummary;
  equipment: Equipment;
  position: [number, number, number];
  colors: DotColors;
  iconSize: number;
  selected: boolean;
  floorSelected: boolean;
  blinkRef: { current: boolean };
  onSelect?: (id: string) => void;
  onHover: (hover: Hover | null) => void;
}) {
  const [hover, setHover] = useState(false);
  const badgeMat = useRef<SpriteMaterial>(null);
  const alarming = device.status === 'warning' || device.status === 'fault';
  const icon = iconTexture(equipment, colors.equipment, colors.ring);
  const badge = badgeTexture(device.status, colors);
  const halo = haloTexture(colors.accent);
  const scale = iconSize * (selected || hover ? 1.22 : floorSelected ? 1.1 : 1);
  const iconY = SLAB + 0.12 + iconSize * 0.48;

  // 경보·값 이상 배지만 깜박인다(BlinkClock이 다시 그릴 때만 실행된다)
  useFrame(() => {
    if (badgeMat.current && alarming) badgeMat.current.opacity = blinkRef.current ? 1 : 0.25;
  });

  return (
    <group
      position={position}
      onClick={(e) => {
        e.stopPropagation();
        onSelect?.(device.id);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHover(true);
        onHover({ device, equipment, x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY });
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        setHover(false);
        onHover(null);
        document.body.style.cursor = '';
      }}
    >
      {/* 1) 바닥 표시: 2D 도면과 같은 상태 모양을 작게 */}
      <group position={[0, SLAB + 0.08, 0]} scale={0.7}>
        <StatusMarker status={device.status} color={colors.status} />
      </group>
      {/* 바닥 표시와 아이콘을 잇는 기둥 */}
      <mesh position={[0, (SLAB + iconY - iconSize * 0.4) / 2, 0]} raycast={() => null}>
        <cylinderGeometry args={[0.012, 0.012, Math.max(0.05, iconY - iconSize * 0.4 - SLAB), 6]} />
        <meshBasicMaterial color={colors.equipment} transparent opacity={0.7} />
      </mesh>
      {/* 2) 설비 종류 아이콘 (항상 정면) — 텍스처의 원판이 왼쪽 아래에 있어서 중심을 맞춰 옮긴다 */}
      <group position={[0, iconY, 0]} scale={scale}>
        {(selected || hover) && (
          <sprite center={[0.4375, 0.4375]} raycast={() => null} renderOrder={2}>
            <spriteMaterial map={halo} transparent depthTest={false} />
          </sprite>
        )}
        <sprite center={[0.4375, 0.4375]} renderOrder={3}>
          <spriteMaterial map={icon} transparent depthTest={false} />
        </sprite>
        {/* 3) 상태 배지 */}
        {badge && (
          <sprite center={[0.4375, 0.4375]} raycast={() => null} renderOrder={4}>
            <spriteMaterial ref={badgeMat} map={badge} transparent depthTest={false} />
          </sprite>
        )}
      </group>
    </group>
  );
}

/**
 * 층 이름표. drei <Html>은 React 19 개발 모드에서 루트 해제 경고가 나서,
 * 2D 캔버스에 글자를 그려 스프라이트로 붙인다.
 */
function FloorLabel({
  text,
  position,
  color,
}: {
  text: string;
  position: [number, number, number];
  color: string;
}) {
  const texture = labelTexture(text, color);
  return (
    <sprite position={position} scale={[0.9, 0.9, 1]} raycast={() => null}>
      <spriteMaterial map={texture} transparent depthTest={false} />
    </sprite>
  );
}

/** 마우스를 올린 설비. 툴팁은 3D 장면 밖의 일반 DOM으로 그린다(drei Html을 켰다 껐다 하면 React 19에서 경고가 난다). */
type Hover = { device: DeviceSummary; equipment: Equipment; x: number; y: number };

function FloorSlab({
  floor,
  index,
  devices,
  colors,
  selected,
  dimmed,
  selectedDeviceId,
  blinkRef,
  onSelectFloor,
  onSelectDevice,
  onHover,
}: {
  floor: FloorConfig;
  index: number;
  devices: readonly DeviceSummary[];
  colors: Record<ColorKey, string>;
  selected: boolean;
  dimmed: boolean;
  selectedDeviceId: string | null;
  blinkRef: { current: boolean };
  onSelectFloor: (id: string) => void;
  onSelectDevice?: (id: string) => void;
  onHover: (hover: Hover | null) => void;
}) {
  const [hover, setHover] = useState(false);
  const y = index * STEP;
  const kind = floor.kind ?? 'office';
  const status = worstStatus(devices.map((d) => d.status));
  const statusColor = status ? colors[`bms-${status}` as ColorKey] : colors['bms-offline'];
  const positions = useMemo(() => devicePositions(floor.id, devices), [floor.id, devices]);
  const opacity = dimmed ? 0.06 : selected ? 0.22 : hover ? 0.16 : 0.1;
  // 지하층은 흙벽처럼 어둡고 덜 투명하게, 옥상은 유리벽 대신 낮은 난간
  const wallColor = kind === 'basement' ? colors['iso-right'] : colors['bms-accent'];
  const wallOpacity = kind === 'basement' ? Math.min(0.5, opacity * 2.4) : opacity;
  const iconSize = kind === 'basement' ? ICON_BASEMENT : ICON;

  return (
    <group position={[0, y, 0]}>
      {/* 바닥 판 */}
      <mesh
        position={[0, SLAB / 2, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectFloor(floor.id);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHover(true);
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          setHover(false);
          document.body.style.cursor = '';
        }}
      >
        <boxGeometry args={[W, SLAB, D]} />
        <meshStandardMaterial
          color={
            selected
              ? colors['iso-top-selected']
              : kind === 'roof'
                ? colors['iso-edge']
                : colors['iso-top']
          }
          transparent
          opacity={dimmed ? 0.3 : 0.82}
        />
        <Edges color={selected || hover ? colors['bms-accent'] : colors['iso-edge']} />
      </mesh>

      {kind === 'roof' ? (
        /* 옥상 난간 */
        <mesh position={[0, SLAB + 0.11, 0]} raycast={() => null}>
          <boxGeometry args={[W, 0.22, D]} />
          <meshStandardMaterial
            color={colors['bms-accent']}
            transparent
            opacity={dimmed ? 0.04 : 0.12}
            depthWrite={false}
          />
          <Edges color={selected ? colors['bms-accent'] : colors['iso-edge']} />
        </mesh>
      ) : (
        /* 유리 벽 (지하는 어두운 벽) */
        <mesh position={[0, FH / 2 + SLAB / 2, 0]} raycast={() => null}>
          <boxGeometry args={[W, FH - SLAB, D]} />
          <meshStandardMaterial
            color={wallColor}
            transparent
            opacity={wallOpacity}
            depthWrite={false}
          />
          <Edges color={selected ? colors['bms-accent'] : colors['iso-edge']} />
        </mesh>
      )}

      {/* 오른쪽 면 상태 띠: 층에서 가장 심각한 상태 */}
      <mesh position={[W / 2 + 0.03, SLAB + 0.04, 0]} raycast={() => null}>
        <boxGeometry args={[0.04, 0.08, D]} />
        <meshBasicMaterial color={statusColor} />
      </mesh>

      {/* 설비 (흐린 층은 숨긴다) */}
      {!dimmed &&
        devices.map((d) => {
          const [px, pz] = positions.get(d.id) ?? [0, 0];
          const eq = equipmentOf(d);
          return (
            <DeviceDot
              key={d.id}
              device={d}
              equipment={eq}
              position={[px, 0, pz]}
              colors={{
                status: colors[`bms-${d.status}` as ColorKey],
                equipment: colors[`bms-eq-${eq}` as ColorKey],
                ring: '#ffffff',
                accent: colors['bms-accent'],
                warning: colors['bms-warning'],
                fault: colors['bms-fault'],
                offline: colors['bms-offline'],
                ink: '#1a1a1a',
              }}
              iconSize={iconSize}
              selected={d.id === selectedDeviceId}
              floorSelected={selected}
              blinkRef={blinkRef}
              onSelect={onSelectDevice}
              onHover={onHover}
            />
          );
        })}

      {/* 층 이름표 */}
      <FloorLabel
        text={shortFloorLabel(floor)}
        position={[-W / 2 - 0.6, FH / 2, D / 2]}
        color={selected ? colors['bms-accent'] : colors['bms-text']}
      />
    </group>
  );
}

/** 수직 전력 간선(EPS)과 공조 덕트 샤프트. 배경 구조이므로 옅게 그리고 누를 수 없다. */
function Shafts({
  height,
  colors,
  dimmed,
}: {
  height: number;
  colors: Record<ColorKey, string>;
  dimmed: boolean;
}) {
  const [px, pz] = toScene(SHAFTS.power.x, SHAFTS.power.y);
  const [dx, dz] = toScene(SHAFTS.duct.x, SHAFTS.duct.y);
  const o = dimmed ? 0.5 : 1;
  return (
    <group>
      <mesh position={[px, height / 2, pz]} raycast={() => null}>
        <boxGeometry args={[0.1, height, 0.1]} />
        <meshBasicMaterial
          color={colors['bms-eq-electric']}
          transparent
          opacity={0.32 * o}
          depthWrite={false}
        />
      </mesh>
      <mesh position={[dx, height / 2, dz]} raycast={() => null}>
        <boxGeometry args={[0.32, height, 0.22]} />
        <meshBasicMaterial
          color={colors['bms-duct']}
          transparent
          opacity={0.16 * o}
          depthWrite={false}
        />
        <Edges color={colors['bms-duct']} />
      </mesh>
    </group>
  );
}

export default function Building3D({
  floors,
  devices,
  selectedFloorId,
  selectedDeviceId = null,
  onSelectFloor,
  onSelectDevice,
  large = false,
}: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const colors = useCssColors(wrap, COLOR_KEYS, FALLBACK);
  const [animate] = useState(() => !prefersReducedMotion());
  const [hover, setHover] = useState<Hover | null>(null);
  const blinkRef = useRef(true);

  // 아래층부터 쌓는다
  const ordered = useMemo(() => [...floors].sort((a, b) => a.level - b.level), [floors]);
  const byFloor = useMemo(() => {
    const m = new Map<string, DeviceSummary[]>();
    for (const d of devices) m.set(d.floorId, [...(m.get(d.floorId) ?? []), d]);
    return m;
  }, [devices]);
  const height = (ordered.length - 1) * STEP + FH;
  /** 지면 높이: 첫 지상층 바닥 */
  const groundIndex = Math.max(
    0,
    ordered.findIndex((f) => f.level >= 1),
  );
  const groundY = groundIndex * STEP - 0.05;
  const hasAlarm = devices.some((d) => d.status === 'warning' || d.status === 'fault');
  const label = `${ordered[0]?.label ?? '최하층'}부터 ${ordered.at(-1)?.label ?? '최상층'}까지 ${ordered.length}개 층 건물 3D 모형. 층이나 설비 아이콘을 누르면 선택됩니다. 키보드로는 아래 층 목록을 쓰세요.`;

  return (
    <div ref={wrap} className={styles.wrap} data-large={large}>
      <Canvas
        className={styles.canvas}
        frameloop="demand"
        camera={{ position: [10, 8, 11], fov: FOV }}
        dpr={[1, 2]}
        // 캔버스 안 대체 내용은 화면에 보이지 않는다. 버튼을 넣으면 보이지 않는 Tab 정지점이 생기므로 글만 둔다.
        // WebGL이 실패하면 바깥 WebGLErrorBoundary가 버튼 있는 2D 모형으로 바꾼다
        fallback={<p>{label}</p>}
        onPointerMissed={() => (document.body.style.cursor = '')}
        aria-label={label}
        role="img"
      >
        <CameraRig height={height} damping={animate} />
        <BlinkClock on={animate && hasAlarm} blinkRef={blinkRef} />
        <ambientLight intensity={0.75} />
        <directionalLight position={[6, 12, 8]} intensity={1.1} />
        <group position={[0, -height / 2, 0]}>
          {/* 지면 (지하층과 지상층의 경계) */}
          <mesh position={[0, groundY, 0]} raycast={() => null}>
            <boxGeometry args={[W + 2.4, 0.04, D + 2.4]} />
            <meshStandardMaterial
              color={colors['iso-ground']}
              transparent
              opacity={0.55}
              depthWrite={false}
            />
            <Edges color={colors['iso-edge']} />
          </mesh>
          <Shafts height={height} colors={colors} dimmed={selectedFloorId !== null} />
          {ordered.map((floor, i) => (
            <FloorSlab
              key={floor.id}
              floor={floor}
              index={i}
              devices={byFloor.get(floor.id) ?? []}
              colors={colors}
              selected={floor.id === selectedFloorId}
              dimmed={selectedFloorId !== null && floor.id !== selectedFloorId}
              selectedDeviceId={selectedDeviceId}
              blinkRef={blinkRef}
              onSelectFloor={onSelectFloor}
              onSelectDevice={onSelectDevice}
              onHover={setHover}
            />
          ))}
        </group>
      </Canvas>
      {hover && (
        <div className={styles.tip} style={{ left: hover.x, top: hover.y }} aria-hidden>
          <strong>{hover.device.name}</strong>
          <span>
            {hover.device.id} · {EQUIPMENT_LABEL[hover.equipment]} ·{' '}
            {STATUS_LABEL[hover.device.status]}
          </span>
        </div>
      )}
      <p className={styles.hint} aria-hidden>
        끌어서 회전 · 휠로 확대 · 층이나 설비 아이콘을 누르면 선택
      </p>
    </div>
  );
}
