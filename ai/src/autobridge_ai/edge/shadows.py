"""named Shadow(config · command · twin) 사본 — 로컬은 메모리 · 파일이 원본, AWS는 IoT Device Shadow를 MQTT로 따라간다."""

from __future__ import annotations

import json
import logging
import threading
import time
from collections.abc import Callable
from pathlib import Path

from autobridge_ai.settings import Settings

log = logging.getLogger(__name__)

CLIENT_ID = "autobridge-edge"
SHADOW_NAMES = {"config", "command", "twin"}


def thing(device_id: str) -> str:
    return f"autobridge-{device_id}"


def drop_nulls(value):
    """IoT Device Shadow처럼 null 칸을 지움 (desired · reported 자체가 null이면 문서 칸 삭제)."""
    if isinstance(value, dict):
        return {k: drop_nulls(v) for k, v in value.items() if v is not None}
    return value


class Shadows:
    """named Shadow의 desired · reported 사본 ((thing, name) → 문서)."""

    def __init__(self) -> None:
        self._docs: dict[tuple[str, str], dict] = {}
        self._versions: dict[tuple[str, str], int] = {}  # desired가 바뀐 순서 (설비끼리 비교)
        self._desired_at: dict[tuple[str, str], float] = {}  # desired를 쓴 시각 (epoch 초)
        self._seq = 0
        self._lock = threading.Lock()

    def get(self, thing_name: str, name: str) -> dict:
        with self._lock:
            return dict(self._docs.get((thing_name, name), {"desired": None, "reported": None}))

    def update(
        self, thing_name: str, name: str, state: dict, *, desired_at: float | None = None
    ) -> dict:
        """state의 desired · reported를 통째로 바꾼다 (없는 키는 그대로, null 칸은 지움)."""
        state = {k: drop_nulls(v) for k, v in state.items()}
        with self._lock:
            key = (thing_name, name)
            doc = self._docs.setdefault(key, {"desired": None, "reported": None})
            if "desired" in state and state["desired"] != doc["desired"]:
                self._seq += 1
                self._versions[key] = self._seq
                self._desired_at[key] = time.time() if desired_at is None else desired_at
            doc.update({k: state[k] for k in ("desired", "reported") if k in state})
            return dict(doc)

    def items(self, name: str) -> list[dict]:
        """이름이 name인 Shadow 모두 — [{thingName, version, state}]."""
        with self._lock:
            return [
                {"thingName": t, "version": self._versions.get((t, n), 0), "state": dict(doc)}
                for (t, n), doc in self._docs.items()
                if n == name
            ]

    def desired(self, thing_name: str, name: str) -> dict | None:
        return self.get(thing_name, name)["desired"]

    def desired_at(self, thing_name: str, name: str) -> float | None:
        with self._lock:
            return self._desired_at.get((thing_name, name))

    def report(self, thing_name: str, name: str, reported: dict) -> None:
        self.update(thing_name, name, {"reported": reported})

    def watch(self, thing_name: str, name: str) -> None:
        """IoT에서는 구독을 시작한다. 로컬은 할 일 없음."""

    def things(self) -> set[str]:
        with self._lock:
            return {t for t, _ in self._docs}

    def delete(self, thing_name: str) -> int:
        """설비 하나의 named Shadow 모두 지움 (IoT DeleteThingShadow와 같음, 로컬 정리용). 지운 수."""
        with self._lock:
            keys = [k for k in self._docs if k[0] == thing_name]
            for k in keys:
                self._docs.pop(k)
                self._versions.pop(k, None)
                self._desired_at.pop(k, None)
            return len(keys)


class FileShadows(Shadows):
    """로컬 Shadow를 JSON 파일에 남긴다 (AUTOBRIDGE_LOCAL_SHADOW_FILE) — 게이트웨이를 다시 띄워도 승인된
    설비의 config · command · twin 문서가 그대로 남는다 (IoT Device Shadow와 같게)."""

    def __init__(self, path: str | Path) -> None:
        super().__init__()
        self.path = Path(path)
        try:
            saved = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return
        except (OSError, ValueError) as exc:
            log.warning("로컬 Shadow 파일을 읽지 못함 — 빈 상태로 시작: %s", exc)
            return
        for item in saved.get("items", []):
            key = (item["thingName"], item["name"])
            self._docs[key] = {"desired": item.get("desired"), "reported": item.get("reported")}
            self._versions[key] = int(item.get("version", 0))
            if item.get("desiredAt") is not None:
                self._desired_at[key] = float(item["desiredAt"])
        self._seq = max(self._versions.values(), default=0)

    def update(
        self, thing_name: str, name: str, state: dict, *, desired_at: float | None = None
    ) -> dict:
        before = self.get(thing_name, name)
        doc = super().update(thing_name, name, state, desired_at=desired_at)
        if doc != before:
            self._save()
        return doc

    def delete(self, thing_name: str) -> int:
        gone = super().delete(thing_name)
        if gone:
            self._save()
        return gone

    def _save(self) -> None:
        with self._lock:
            items = [
                {
                    "thingName": t,
                    "name": n,
                    "version": self._versions.get((t, n), 0),
                    "desiredAt": self._desired_at.get((t, n)),
                }
                | doc
                for (t, n), doc in self._docs.items()
            ]
        tmp = self.path.with_suffix(".tmp")
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp.write_text(json.dumps({"items": items}, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self.path)
        except OSError as exc:
            log.warning("로컬 Shadow 파일을 쓰지 못함: %s", exc)


def _desired_time(metadata: dict | None) -> float | None:
    """Shadow 메타데이터에서 desired를 쓴 시각 — 칸마다 timestamp(epoch 초)가 있어 가장 늦은 것."""
    stamps: list[float] = []

    def walk(node) -> None:
        if isinstance(node, dict):
            if isinstance(node.get("timestamp"), int | float):
                stamps.append(float(node["timestamp"]))
            for value in node.values():
                walk(value)

    walk((metadata or {}).get("desired"))
    return max(stamps, default=None)


class IotShadows(Shadows):
    """IoT Device Shadow를 MQTT로 따라가는 사본 (update/documents · get/accepted 구독)."""

    def __init__(self, connection) -> None:
        super().__init__()
        self.conn = connection
        self._watched: set[tuple[str, str]] = set()
        self._doc_versions: dict[tuple[str, str], int] = {}  # 받은 Shadow 문서 version

    @staticmethod
    def topic(thing_name: str, name: str, op: str) -> str:
        return f"$aws/things/{thing_name}/shadow/name/{name}/{op}"

    def resume(self) -> threading.Thread:
        """새 세션으로 다시 연결됨 — 구독이 없어졌으므로 모두 다시 구독하고 get으로 놓친 상태를 받는다.

        CRT 이벤트 스레드에서 불리므로 기다리지 않고 별도 스레드에서 한다. 실패한 것은 다음 watch()가
        다시 시도한다."""
        watched, self._watched = set(self._watched), set()

        def again() -> None:
            for thing_name, name in sorted(watched):
                self.watch(thing_name, name)

        worker = threading.Thread(target=again, daemon=True)
        worker.start()
        return worker

    def _replace(self, key: tuple[str, str], doc: dict) -> None:
        """받은 전체 상태로 교체 — 빠진 칸은 지워진 것. QoS1 재전송 · 순서 뒤바뀜으로 온 옛 문서는 버린다."""
        version = doc.get("version")
        with self._lock:
            last = self._doc_versions.get(key)
            if isinstance(version, int) and last is not None and version <= last:
                return
            if isinstance(version, int):
                self._doc_versions[key] = version
        state = doc.get("state") or {}
        whole = {k: state.get(k) for k in ("desired", "reported")}
        Shadows.update(self, *key, whole, desired_at=_desired_time(doc.get("metadata")))

    def watch(self, thing_name: str, name: str) -> None:
        from awscrt import mqtt

        if (thing_name, name) in self._watched:
            return
        key = (thing_name, name)

        def on_documents(topic: str, payload: bytes, **_: object) -> None:
            self._replace(key, json.loads(payload)["current"])

        def on_get(topic: str, payload: bytes, **_: object) -> None:
            self._replace(key, json.loads(payload))

        try:
            for op, callback in (("update/documents", on_documents), ("get/accepted", on_get)):
                future, _ = self.conn.subscribe(
                    self.topic(thing_name, name, op), mqtt.QoS.AT_LEAST_ONCE, callback
                )
                future.result(10)
            self.conn.publish(self.topic(thing_name, name, "get"), "{}", mqtt.QoS.AT_LEAST_ONCE)
        except Exception as exc:  # 구독 · get이 실패하면 등록하지 않음 — 다음 호출에서 다시
            log.warning("%s %s Shadow 구독 실패: %s", thing_name, name, exc)
            return
        self._watched.add(key)  # 두 구독과 get 요청을 모두 시작한 뒤에만

    def report(self, thing_name: str, name: str, reported: dict) -> None:
        from awscrt import mqtt

        # 사본은 Shadow가 update/documents로 확인해 줄 때만 바뀜 — 발행만으로 전달됐다고 보지 않음
        payload = json.dumps({"state": {"reported": reported}})
        topic = self.topic(thing_name, name, "update")
        try:
            self.conn.publish(topic, payload, mqtt.QoS.AT_LEAST_ONCE)
        except Exception as exc:  # 연결 끊김 등 — 부른 쪽이 확인될 때까지 다시 보냄
            log.warning("%s %s reported 발행 실패: %s", thing_name, name, exc)


def connect_mqtt(
    settings: Settings,
    client_id: str = CLIENT_ID,
    on_resumed: Callable[[], object] | None = None,
):
    """MQTT over WebSocket + SigV4 (인증서 없이 작업 역할 자격 증명). 가상 미터는 autobridge-meter.

    clean_session이라 새 세션으로 다시 연결되면(session_present=False) 구독이 없어진다 —
    그때 on_resumed(보통 IotShadows.resume)를 부른다."""
    from awscrt import auth
    from awsiot import mqtt_connection_builder

    def resumed(connection, return_code, session_present: bool, **_: object) -> None:
        if not session_present and on_resumed is not None:  # 서버가 구독을 잊음
            on_resumed()

    conn = mqtt_connection_builder.websockets_with_default_aws_signing(
        endpoint=settings.iot_endpoint,
        region=settings.aws_region,
        credentials_provider=auth.AwsCredentialsProvider.new_default_chain(),
        client_id=client_id,
        clean_session=True,
        keep_alive_secs=30,
        on_connection_resumed=resumed,
    )
    conn.connect().result(30)
    return conn
