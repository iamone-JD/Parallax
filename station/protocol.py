"""Protocolos binarios/JSON de baja latencia (< 30-40 ms) y estado de Salón de Clases Parallax.

Implementa:
- Paquete binario IMU `PXIM` (24 bytes, little-endian) y JSON para MPU6050 / BNO085 + ToF a 100-200 Hz.
- Filtro complementario de 6 ejes (`ComplementaryImuFilter`) para fusión local de MPU6050.
- Fragmentación y reensamblado UDP sin retraso acumulativo `PXF1` (MJPEG sobre UDP / Multicast):
  descarta inmediatamente cuadros incompletos cuando llega un `frame_id` más reciente.
- `ClassroomHub`: gestión thread-safe de Modo A (Guiado), Modo B1 (4 zonas fijas) y Modo B2
  (Espacio Libre IMU acotado a 4 flujos de video puro o 20+ alumnos en Estrategia Híbrida).
"""

from __future__ import annotations

from collections import deque
import hmac
import json
import math
import queue
import re
import secrets
import struct
import threading
import time
from dataclasses import dataclass, field
from typing import Any

IMU_MAGIC = b'PXIM'
IMU_STRUCT = struct.Struct('<4sIffff')  # magic(4), device_num(4), yaw, pitch, roll, tof_mm (24 B)

FRAME_MAGIC = b'PXF1'
FRAME_HEADER = struct.Struct('<4sIHBBH')  # magic(4), frame_id(4), chunk_idx(2), chunk_total(1), zone_id(1), payload_len(2) = 14 B
DEFAULT_MAX_UDP_PAYLOAD = 1150

VALID_MODES = ('A', 'B1', 'B2')
VALID_ZONES = ('front', 'right', 'back', 'left')
MAX_B2_VIDEO_CLIENTS = 4

WORKBENCH_CLASSROOM_SCHEMA = 'parallax.workbench.classroom.v1'
WORKBENCH_RESOURCE_VERSION = 'v2.6'
VISION_EVENT_SCHEMA = 'parallax.vision.v1'
VALID_VISION_KINDS = ('fiducial', 'texture', 'object')
VALID_VISION_SOURCES = ('station-opencv', 'browser-fiducial', 'browser-texture')
MAX_VISION_PAYLOAD_BYTES = 8 * 1024
VALID_WORKBENCH_LABS = ('arm', 'atom', 'network')
VALID_WORKBENCH_TYPES = ('snapshot', 'delta')
MAX_WORKBENCH_HISTORY = 64
MAX_WORKBENCH_PAYLOAD_BYTES = 32 * 1024
MAX_WORKBENCH_JSON_DEPTH = 10
MAX_SSE_CLIENTS = 64

_SESSION_RE = re.compile(r'^[A-Za-z0-9_-]{1,48}$')
_CLIENT_ID_RE = re.compile(r'^[A-Za-z0-9._-]{1,48}$')
_ID_RE = re.compile(r'^[A-Za-z0-9._:-]{1,64}$')
_STATUS_RE = re.compile(r'^[A-Za-z0-9_-]{1,48}$')
_CTRL_CHARS_RE = re.compile(r'[\x00-\x1f\x7f]')
_FORBIDDEN_KEYS = frozenset({'__proto__', 'constructor', 'prototype'})
_UNSAFE_URI_RE = re.compile(r'^(?:javascript:|data:|vbscript:|file:|http://)', re.IGNORECASE)


def reject_json_non_finite(token: str) -> Any:
    """Impide que json.loads acepte NaN/Infinity/-Infinity no estándar."""
    raise ValueError(f'non_finite_json_constant:{token}')


def _strip_replace_markers(value: Any) -> Any:
    if isinstance(value, list):
        return [_strip_replace_markers(item) for item in value]
    if isinstance(value, dict):
        return {
            k: _strip_replace_markers(v)
            for k, v in value.items()
            if k != '__replace__' and k not in _FORBIDDEN_KEYS
        }
    return value


def _validate_json_tree(value: Any, depth: int = 0) -> bool:
    """Valida recursivamente que una estructura JSON tenga solo valores finitos y claves seguras."""
    if depth > MAX_WORKBENCH_JSON_DEPTH:
        return False
    if value is None or isinstance(value, bool):
        return True
    if isinstance(value, (int, float)):
        return math.isfinite(value)
    if isinstance(value, str):
        if len(value) > 512 or _CTRL_CHARS_RE.search(value):
            return False
        if _UNSAFE_URI_RE.match(value.strip()):
            return False
        return True
    if isinstance(value, list):
        if len(value) > 256:
            return False
        return all(_validate_json_tree(item, depth + 1) for item in value)
    if isinstance(value, dict):
        if len(value) > 128:
            return False
        for k, v in value.items():
            if not isinstance(k, str) or not k or len(k) > 96 or k in _FORBIDDEN_KEYS or _CTRL_CHARS_RE.search(k):
                return False
            if not _validate_json_tree(v, depth + 1):
                return False
        return True
    return False


def _merge_snapshot_delta(base_snap: dict[str, Any] | None, delta: dict[str, Any]) -> dict[str, Any]:
    """Aplica un delta compacto sobre la instantánea previa sin mutar la original ni filtrar __replace__."""
    if delta.get('__replace__') is True:
        return _strip_replace_markers(delta)
    merged = json.loads(json.dumps(base_snap)) if isinstance(base_snap, dict) else {}
    for k, v in delta.items():
        if k in _FORBIDDEN_KEYS or k == '__replace__':
            continue
        if isinstance(v, dict) and isinstance(merged.get(k), dict) and not v.get('__replace__'):
            merged[k] = _merge_snapshot_delta(merged[k], v)
        else:
            merged[k] = _strip_replace_markers(v)
    return merged


def is_valid_session_id(raw: str | None) -> bool:
    return isinstance(raw, str) and bool(_SESSION_RE.match(raw))


def sanitize_session_id(raw: str | None, fallback: str = 'aula-demo-01') -> str:
    if is_valid_session_id(raw):
        return raw  # type: ignore[return-value]
    return fallback


def validate_vision_event(data: Any) -> tuple[bool, str]:
    """Valida estrictamente un evento de detección de texturas/fiduciales (`parallax.vision.v1`)."""
    if not isinstance(data, dict):
        return False, 'expected_object'
    if data.get('schema') != VISION_EVENT_SCHEMA:
        return False, 'invalid_schema'
    if data.get('source') not in VALID_VISION_SOURCES:
        return False, 'invalid_source'
    if data.get('kind') not in VALID_VISION_KINDS:
        return False, 'invalid_kind'
    ev_id = data.get('id')
    if not isinstance(ev_id, str) or not _ID_RE.match(ev_id) or '..' in ev_id:
        return False, 'invalid_id'
    label = data.get('label')
    if not isinstance(label, str) or not label.strip() or len(label) > 96 or _CTRL_CHARS_RE.search(label):
        return False, 'invalid_label'
    if _UNSAFE_URI_RE.match(label.strip()):
        return False, 'unsafe_label'
    lab = data.get('lab')
    if lab is not None and lab not in VALID_WORKBENCH_LABS:
        return False, 'invalid_lab'
    conf = data.get('confidence')
    if isinstance(conf, bool) or not isinstance(conf, (int, float)) or not math.isfinite(conf) or not (0.0 <= float(conf) <= 1.0):
        return False, 'invalid_confidence'
    inliers = data.get('inliers')
    if inliers is not None and (isinstance(inliers, bool) or not isinstance(inliers, int) or inliers < 0 or inliers > 10000):
        return False, 'invalid_inliers'
    corners = data.get('cornersPx')
    if corners is not None:
        if not isinstance(corners, list) or len(corners) != 4:
            return False, 'invalid_corners'
        for pt in corners:
            if not isinstance(pt, list) or len(pt) != 2:
                return False, 'invalid_corner_point'
            if any(isinstance(c, bool) or not isinstance(c, (int, float)) or not math.isfinite(c) for c in pt):
                return False, 'non_finite_corner'
    if not _validate_json_tree(data):
        return False, 'invalid_json_tree'
    if len(json.dumps(data, ensure_ascii=False).encode('utf-8')) > MAX_VISION_PAYLOAD_BYTES:
        return False, 'payload_too_large'
    return True, 'ok'


def sanitize_client_id(raw: str | None) -> str:
    if isinstance(raw, str) and _CLIENT_ID_RE.match(raw):
        return raw
    return f'sse-{secrets.token_hex(4)}'


def validate_workbench_commit(data: Any) -> tuple[bool, str]:
    """Valida contrato, tipos finitos, IDs seguros y tamaño de un commit docente Workbench."""
    if not isinstance(data, dict):
        return False, 'expected_object'
    if data.get('schema') != WORKBENCH_CLASSROOM_SCHEMA:
        return False, 'invalid_schema'
    session = data.get('session')
    if not isinstance(session, str) or not _SESSION_RE.match(session):
        return False, 'invalid_session'
    lab = data.get('lab')
    if lab not in VALID_WORKBENCH_LABS:
        return False, 'invalid_lab'
    msg_type = data.get('type')
    if msg_type not in VALID_WORKBENCH_TYPES:
        return False, 'invalid_type'
    base_rev = data.get('baseRevision')
    if isinstance(base_rev, bool) or not isinstance(base_rev, int) or base_rev < 0:
        return False, 'invalid_base_revision'

    payload = data.get('payload')
    if not isinstance(payload, dict):
        return False, 'invalid_payload'
    if payload.get('rejected') is True:
        return False, 'rejected_operation_not_publishable'

    focus_id = payload.get('focusId')
    if focus_id is not None and (not isinstance(focus_id, str) or not _ID_RE.match(focus_id) or '..' in focus_id):
        return False, 'invalid_focus_id'

    instruction = payload.get('instruction')
    if instruction is not None:
        if not isinstance(instruction, str) or len(instruction) > 240 or _CTRL_CHARS_RE.search(instruction):
            return False, 'invalid_instruction'
        if _UNSAFE_URI_RE.match(instruction.strip()):
            return False, 'unsafe_instruction'

    status = payload.get('status')
    if status is not None and (not isinstance(status, str) or not _STATUS_RE.match(status)):
        return False, 'invalid_status'

    if msg_type == 'snapshot':
        snap = payload.get('snapshot')
        if not isinstance(snap, dict) or not _validate_json_tree(snap):
            return False, 'invalid_snapshot'
    else:
        has_state_delta = isinstance(payload.get('delta'), dict)
        has_snap = isinstance(payload.get('snapshot'), dict)
        has_guidance = (focus_id is not None) or (instruction is not None) or (status is not None)
        if not (has_state_delta or has_snap or has_guidance):
            return False, 'empty_delta'
        if has_state_delta and not _validate_json_tree(payload['delta']):
            return False, 'invalid_delta'
        if has_snap and not _validate_json_tree(payload['snapshot']):
            return False, 'invalid_snapshot'

    if not _validate_json_tree(payload):
        return False, 'invalid_payload_tree'

    encoded_len = len(json.dumps(data, ensure_ascii=False).encode('utf-8'))
    if encoded_len > MAX_WORKBENCH_PAYLOAD_BYTES:
        return False, 'payload_too_large'
    return True, 'ok'


def pack_imu_binary(device_num: int, yaw: float, pitch: float, roll: float, tof_mm: float = 450.0) -> bytes:
    """Empaqueta una lectura IMU + ToF en 24 bytes little-endian (ideal para ESP32-S3 a 100-200 Hz)."""
    return IMU_STRUCT.pack(IMU_MAGIC, int(device_num) & 0xFFFFFFFF, float(yaw), float(pitch), float(roll), float(tof_mm))


def parse_imu_packet(raw: bytes) -> dict[str, Any] | None:
    """Decodifica paquete IMU binario (`PXIM`, 24 B) o JSON UTF-8 compacto."""
    if not raw:
        return None
    if len(raw) >= IMU_STRUCT.size and raw[:4] == IMU_MAGIC:
        _, dev_num, yaw, pitch, roll, tof_mm = IMU_STRUCT.unpack_from(raw, 0)
        if not all(math.isfinite(v) for v in (yaw, pitch, roll, tof_mm)):
            return None
        return {
            'id': f'glass-{dev_num}',
            'yaw': round(yaw, 3),
            'pitch': round(pitch, 3),
            'roll': round(roll, 3),
            'tof_mm': round(tof_mm, 1),
            'format': 'binary',
        }
    try:
        obj = json.loads(raw.decode('utf-8'))
        if not isinstance(obj, dict):
            return None
        yaw = float(obj.get('yaw', 0.0))
        pitch = float(obj.get('pitch', 0.0))
        roll = float(obj.get('roll', 0.0))
        tof_mm = float(obj.get('tof_mm', 450.0))
        if not all(math.isfinite(v) for v in (yaw, pitch, roll, tof_mm)):
            return None
        return {
            'id': str(obj.get('id', 'glass-json'))[:32],
            'yaw': round(yaw, 3),
            'pitch': round(pitch, 3),
            'roll': round(roll, 3),
            'tof_mm': round(tof_mm, 1),
            'format': 'json',
        }
    except (UnicodeDecodeError, json.JSONDecodeError, TypeError, ValueError):
        return None


class ComplementaryImuFilter:
    """Filtro complementario ligero para sensores 6 ejes (MPU6050: acelerómetro + giroscopio)."""

    def __init__(self, alpha: float = 0.96) -> None:
        self.alpha = max(0.5, min(0.995, float(alpha)))
        self.yaw = 0.0
        self.pitch = 0.0
        self.roll = 0.0

    def update(self, ax: float, ay: float, az: float, gx_dps: float, gy_dps: float, gz_dps: float, dt: float) -> dict[str, float]:
        dt = max(0.0005, min(0.2, float(dt)))
        accel_pitch = math.degrees(math.atan2(-ax, math.hypot(ay, az) or 1e-6))
        accel_roll = math.degrees(math.atan2(ay, az if abs(az) > 1e-6 else 1e-6))

        self.pitch = self.alpha * (self.pitch + gy_dps * dt) + (1.0 - self.alpha) * accel_pitch
        self.roll = self.alpha * (self.roll + gx_dps * dt) + (1.0 - self.alpha) * accel_roll
        # Yaw integrado (en MPU6050 sin magnetómetro requiere re-centrado periódico; en BNO085 se usa fusión interna)
        self.yaw = ((self.yaw + gz_dps * dt + 180.0) % 360.0) - 180.0
        return {
            'yaw': round(self.yaw, 3),
            'pitch': round(self.pitch, 3),
            'roll': round(self.roll, 3),
        }


def pack_mjpeg_udp_chunks(
    frame_id: int,
    jpeg_bytes: bytes,
    zone_id: int = 0,
    max_payload: int = DEFAULT_MAX_UDP_PAYLOAD,
) -> list[bytes]:
    """Divide un cuadro JPEG en datagramas UDP `PXF1` seguros para MTU Wi-Fi (sin fragmentación IP)."""
    if not jpeg_bytes:
        return []
    max_payload = max(256, min(1400, int(max_payload)))
    total_chunks = math.ceil(len(jpeg_bytes) / max_payload)
    if total_chunks > 255:
        raise ValueError(f'Cuadro demasiado grande ({len(jpeg_bytes)} bytes -> {total_chunks} fragmentos > 255)')

    chunks: list[bytes] = []
    fid = int(frame_id) & 0xFFFFFFFF
    zid = int(zone_id) & 0xFF
    for idx in range(total_chunks):
        part = jpeg_bytes[idx * max_payload:(idx + 1) * max_payload]
        hdr = FRAME_HEADER.pack(FRAME_MAGIC, fid, idx, total_chunks, zid, len(part))
        chunks.append(hdr + part)
    return chunks


class MjpegUdpReassembler:
    """Reensamblador de fotogramas `PXF1` con política de descarte de cuadros atrasados (sin lag acumulativo)."""

    def __init__(self) -> None:
        self.current_frame_id: int = -1
        self.expected_chunks: int = 0
        self.zone_id: int = 0
        self.parts: dict[int, bytes] = {}
        self.dropped_frames: int = 0
        self.completed_frames: int = 0

    def feed(self, datagram: bytes) -> tuple[int, int, bytes] | None:
        """Ingresa un datagrama UDP `PXF1`. Devuelve `(frame_id, zone_id, jpeg_bytes)` solo si se completa."""
        if len(datagram) < FRAME_HEADER.size or datagram[:4] != FRAME_MAGIC:
            return None
        _, frame_id, chunk_idx, chunk_total, zone_id, payload_len = FRAME_HEADER.unpack_from(datagram, 0)
        payload = datagram[FRAME_HEADER.size:FRAME_HEADER.size + payload_len]
        if len(payload) != payload_len or chunk_total == 0 or chunk_idx >= chunk_total:
            return None

        # Descartar paquetes tardíos de fotogramas anteriores (evita acumulación de latencia)
        if frame_id < self.current_frame_id:
            return None

        if frame_id > self.current_frame_id:
            if self.current_frame_id != -1 and len(self.parts) < self.expected_chunks:
                self.dropped_frames += 1
            self.current_frame_id = frame_id
            self.expected_chunks = chunk_total
            self.zone_id = zone_id
            self.parts = {}

        self.parts[chunk_idx] = payload
        if len(self.parts) == self.expected_chunks:
            full = b''.join(self.parts[i] for i in range(self.expected_chunks))
            self.parts = {}
            self.completed_frames += 1
            return (frame_id, zone_id, full)
        return None


@dataclass
class SseSubscriber:
    client_id: str
    role: str
    zone: str
    session: str = 'aula-demo-01'
    out_queue: queue.Queue = field(default_factory=lambda: queue.Queue(maxsize=24))
    connected_at: float = field(default_factory=time.time)
    dropped_wb_events: int = 0
    resync_snapshots: int = 0
    closed: bool = False


class ClassroomHub:
    """Núcleo thread-safe de la Estación Maestra Parallax (Modos A, B1, B2 y Aula Workbench HTTP/SSE)."""

    def __init__(self, session_id: str = 'aula-demo-01', teacher_token: str | None = None) -> None:
        self._lock = threading.Lock()
        self.mode: str = 'A'
        self.latest_state: dict[str, Any] = {
            'mode': 'A',
            'lab': 'network',
        }
        self.latest_imu: dict[str, dict[str, Any]] = {}
        self.subscribers: dict[str, SseSubscriber] = {}
        self.udp_video_targets: set[tuple[str, int]] = set()
        self.frame_seq: int = 0
        self.frames_broadcast: int = 0
        self.bytes_broadcast: int = 0
        self._imu_timestamps: list[float] = []
        self._started_at: float = time.time()

        # Estado autoritativo del Aula Workbench (Entrega 3 — revisiones ordenadas e instantáneas)
        self.wb_session: str = sanitize_session_id(session_id)
        self.teacher_token: str = teacher_token if (isinstance(teacher_token, str) and len(teacher_token) >= 8) else secrets.token_urlsafe(18)
        self.wb_revision: int = 0
        self.wb_lab: str = 'network'
        self.wb_snapshot: dict[str, Any] | None = None
        self.wb_focus_id: str | None = None
        self.wb_instruction: str = ''
        self.wb_status: str = 'READY'
        self.wb_history: deque[dict[str, Any]] = deque(maxlen=MAX_WORKBENCH_HISTORY)
        self.wb_commits_accepted: int = 0
        self.wb_commits_rejected: int = 0
        self.wb_bytes_broadcast: int = 0
        self.wb_last_msg_bytes: int = 0
        self.wb_dropped_events: int = 0
        self.wb_resync_snapshots: int = 0

        # Telemetría de visión (Opción 4: OpenCV / fiduciales / texturas -> SSE)
        self.latest_vision: dict[str, Any] | None = None
        self.vision_history: deque[dict[str, Any]] = deque(maxlen=24)
        self.vision_events_total: int = 0

    def verify_teacher_token(self, token: str | None) -> bool:
        if not isinstance(token, str) or not token:
            return False
        return hmac.compare_digest(self.teacher_token, token)

    def _build_workbench_snapshot_locked(self) -> dict[str, Any]:
        return {
            'schema': WORKBENCH_CLASSROOM_SCHEMA,
            'session': self.wb_session,
            'revision': self.wb_revision,
            'baseRevision': max(0, self.wb_revision - 1),
            'resourceVersion': WORKBENCH_RESOURCE_VERSION,
            'lab': self.wb_lab,
            'type': 'snapshot',
            'payload': {
                'snapshot': json.loads(json.dumps(self.wb_snapshot)) if self.wb_snapshot is not None else None,
                'focusId': self.wb_focus_id,
                'instruction': self.wb_instruction,
                'status': self.wb_status,
            },
        }

    def get_workbench_snapshot(self, session_id: str | None = None) -> dict[str, Any] | None:
        with self._lock:
            if session_id and session_id != self.wb_session:
                return None
            return self._build_workbench_snapshot_locked()

    def commit_workbench(self, data: dict[str, Any], token: str | None) -> tuple[int, dict[str, Any]]:
        """Valida, versiona (revisión monotónica) y difunde por SSE un cambio confirmado del docente."""
        if not self.verify_teacher_token(token):
            with self._lock:
                self.wb_commits_rejected += 1
            return 403, {'ok': False, 'error': 'unauthorized_sender'}

        ok, reason = validate_workbench_commit(data)
        if not ok:
            with self._lock:
                self.wb_commits_rejected += 1
            return 400, {'ok': False, 'error': reason}

        with self._lock:
            if data['session'] != self.wb_session:
                self.wb_commits_rejected += 1
                return 404, {'ok': False, 'error': 'session_mismatch', 'session': self.wb_session}

            base_rev = int(data['baseRevision'])
            if base_rev != self.wb_revision:
                self.wb_commits_rejected += 1
                return 409, {
                    'ok': False,
                    'error': 'revision_mismatch',
                    'revision': self.wb_revision,
                    'expectedBaseRevision': self.wb_revision,
                }

            payload = data['payload']
            next_lab = data['lab']
            msg_type = data['type']
            lab_changed = next_lab != self.wb_lab

            # Actualizar estado canónico del servidor (para instantáneas y recuperación de clientes lentos)
            if msg_type == 'snapshot':
                self.wb_snapshot = _strip_replace_markers(json.loads(json.dumps(payload['snapshot'])))
            else:
                if isinstance(payload.get('snapshot'), dict):
                    self.wb_snapshot = _strip_replace_markers(json.loads(json.dumps(payload['snapshot'])))
                elif isinstance(payload.get('delta'), dict):
                    base_for_merge = None if lab_changed else self.wb_snapshot
                    self.wb_snapshot = _merge_snapshot_delta(base_for_merge, payload['delta'])
                elif lab_changed:
                    self.wb_commits_rejected += 1
                    return 400, {'ok': False, 'error': 'snapshot_required_on_lab_change'}

            self.wb_lab = next_lab
            self.latest_state['lab'] = next_lab
            if 'focusId' in payload:
                self.wb_focus_id = payload['focusId']
            if 'instruction' in payload and payload['instruction'] is not None:
                self.wb_instruction = payload['instruction'].strip()
            if 'status' in payload and payload['status'] is not None:
                self.wb_status = payload['status']

            self.wb_revision += 1
            self.wb_commits_accepted += 1

            out_payload: dict[str, Any] = {
                'focusId': self.wb_focus_id,
                'instruction': self.wb_instruction,
                'status': self.wb_status,
            }
            if msg_type == 'snapshot':
                out_payload['snapshot'] = json.loads(json.dumps(self.wb_snapshot))
            else:
                if isinstance(payload.get('delta'), dict):
                    out_payload['delta'] = json.loads(json.dumps(payload['delta']))
                elif isinstance(payload.get('snapshot'), dict):
                    out_payload['snapshot'] = json.loads(json.dumps(payload['snapshot']))
                if isinstance(payload.get('action'), dict):
                    out_payload['action'] = json.loads(json.dumps(payload['action']))

            envelope = {
                'schema': WORKBENCH_CLASSROOM_SCHEMA,
                'session': self.wb_session,
                'revision': self.wb_revision,
                'baseRevision': base_rev,
                'resourceVersion': WORKBENCH_RESOURCE_VERSION,
                'lab': self.wb_lab,
                'type': msg_type,
                'ts': round(time.time(), 3),
                'payload': out_payload,
            }
            self.wb_history.append(envelope)

            msg = {'type': 'workbench', 'id': self.wb_revision, 'payload': envelope}
            encoded_bytes = len(json.dumps(msg, ensure_ascii=False).encode('utf-8'))
            self.wb_last_msg_bytes = encoded_bytes

            subs = [s for s in self.subscribers.values() if s.role == 'student' and s.session == self.wb_session]
            snapshot_fallback = self._build_workbench_snapshot_locked()

        for sub in subs:
            self._enqueue_workbench(sub, msg, encoded_bytes, snapshot_fallback)

        return 200, {'ok': True, 'revision': envelope['revision'], 'envelope': envelope}

    def register_sse(
        self,
        client_id: str,
        role: str,
        zone: str,
        session: str | None = None,
        since_revision: int | None = None,
    ) -> SseSubscriber | None:
        clean_role = role if role in ('master', 'student') else 'student'
        clean_zone = zone if zone in VALID_ZONES else 'front'
        clean_session = sanitize_session_id(session, fallback=self.wb_session)
        clean_cid = sanitize_client_id(client_id)
        sub = SseSubscriber(client_id=clean_cid, role=clean_role, zone=clean_zone, session=clean_session)

        initial_msgs: list[dict[str, Any]] = []
        superseded: SseSubscriber | None = None
        with self._lock:
            existing = self.subscribers.get(clean_cid)
            if existing is None and len(self.subscribers) >= MAX_SSE_CLIENTS:
                return None
            if existing is not None:
                existing.closed = True
                superseded = existing
            self.subscribers[clean_cid] = sub
            initial_msgs.append({'type': 'state', 'payload': dict(self.latest_state)})

            # Resolver carrera entre instantánea y suscripción dentro del mismo lock atómico
            if clean_role == 'student' and clean_session == self.wb_session and self.wb_revision > 0:
                if since_revision is not None and since_revision == self.wb_revision:
                    # El cliente reconectó estando ya al día: enviar ACK compacto para salir de `stale` sin duplicar
                    initial_msgs.append({
                        'type': 'workbench_ack',
                        'payload': {
                            'schema': WORKBENCH_CLASSROOM_SCHEMA,
                            'session': self.wb_session,
                            'revision': self.wb_revision,
                        },
                    })
                elif (
                    since_revision is not None
                    and 0 < since_revision < self.wb_revision
                    and self.wb_history
                    and self.wb_history[0]['revision'] <= since_revision + 1
                ):
                    for env in self.wb_history:
                        if env['revision'] > since_revision:
                            initial_msgs.append({'type': 'workbench', 'id': env['revision'], 'payload': env})
                else:
                    snap_env = self._build_workbench_snapshot_locked()
                    initial_msgs.append({'type': 'workbench', 'id': snap_env['revision'], 'payload': snap_env})

        if superseded is not None:
            # Despertar inmediatamente el hilo antiguo para que cierre limpio sin tocar el nuevo suscriptor
            self._enqueue(superseded, {'type': '_close'})
        for msg in initial_msgs:
            self._enqueue(sub, msg)
        return sub

    def unregister_sse(self, client_or_sub: str | SseSubscriber) -> None:
        """Elimina un suscriptor solo si sigue siendo la instancia vigente (evita carreras en recarga)."""
        with self._lock:
            if isinstance(client_or_sub, SseSubscriber):
                cur = self.subscribers.get(client_or_sub.client_id)
                if cur is client_or_sub:
                    del self.subscribers[client_or_sub.client_id]
            else:
                self.subscribers.pop(client_or_sub, None)

    def register_udp_target(self, host: str, port: int) -> bool:
        with self._lock:
            if self.mode == 'B2' and len(self.udp_video_targets) >= MAX_B2_VIDEO_CLIENTS:
                if (host, port) not in self.udp_video_targets:
                    return False
            self.udp_video_targets.add((host, int(port)))
            return True

    def update_state(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            mode = payload.get('mode')
            if mode in VALID_MODES:
                self.mode = mode
            merged = dict(self.latest_state)
            merged.update(payload)
            merged['mode'] = self.mode
            merged['ts'] = round(time.time(), 3)
            self.latest_state = merged
            subs = list(self.subscribers.values())
        msg = {'type': 'state', 'payload': merged}
        for sub in subs:
            if sub.role == 'student':
                self._enqueue(sub, msg)
        return merged

    def ingest_imu(self, sample: dict[str, Any]) -> None:
        now = time.time()
        with self._lock:
            dev_id = str(sample.get('id', 'glass-0'))[:32]
            enriched = dict(sample)
            enriched['ts'] = round(now, 3)
            self.latest_imu[dev_id] = enriched
            self._imu_timestamps.append(now)
            cutoff = now - 2.0
            while self._imu_timestamps and self._imu_timestamps[0] < cutoff:
                self._imu_timestamps.pop(0)
            active_mode = self.mode
            subs = list(self.subscribers.values())

        # En Modo A y Modo B1 los IMUs de estudiantes permanecen inactivos para ahorrar GPU y Wi-Fi
        if active_mode == 'B2':
            msg = {'type': 'imu', 'payload': enriched}
            for sub in subs:
                self._enqueue(sub, msg)

    def ingest_vision(self, event: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        """Valida, almacena y difunde por SSE una detección de fiducial o textura (`parallax.vision.v1`)."""
        ok, reason = validate_vision_event(event)
        if not ok:
            return 400, {'ok': False, 'error': reason}
        enriched = json.loads(json.dumps(event))
        enriched['ts'] = round(time.time(), 3)
        with self._lock:
            self.latest_vision = enriched
            self.vision_history.append(enriched)
            self.vision_events_total += 1
            subs = list(self.subscribers.values())
        msg = {'type': 'vision', 'payload': enriched}
        for sub in subs:
            self._enqueue(sub, msg)
        return 200, {'ok': True, 'event': enriched}

    def get_latest_vision(self) -> dict[str, Any]:
        with self._lock:
            return {
                'schema': VISION_EVENT_SCHEMA,
                'totalEvents': self.vision_events_total,
                'latest': json.loads(json.dumps(self.latest_vision)) if self.latest_vision else None,
                'recent': list(self.vision_history)[-8:],
            }

    def record_frame_sent(self, byte_count: int) -> int:
        with self._lock:
            self.frame_seq += 1
            self.frames_broadcast += 1
            self.bytes_broadcast += byte_count
            return self.frame_seq

    def get_status(self, http_port: int, udp_imu_port: int, udp_video_port: int, multicast_group: str) -> dict[str, Any]:
        now = time.time()
        with self._lock:
            masters = sum(1 for s in self.subscribers.values() if s.role == 'master')
            students = sum(1 for s in self.subscribers.values() if s.role == 'student')
            zones = {z: sum(1 for s in self.subscribers.values() if s.role == 'student' and s.zone == z) for z in VALID_ZONES}
            cutoff = now - 2.0
            recent_imu = [t for t in self._imu_timestamps if t >= cutoff]
            imu_hz = round(len(recent_imu) / 2.0, 1)
            uptime = max(0.1, now - self._started_at)
            kbps = round((self.bytes_broadcast * 8.0 / 1000.0) / uptime, 1)
            return {
                'schema': 'parallax.station.v1',
                'mode': self.mode,
                'lab': self.latest_state.get('lab', 'network'),
                'ports': {
                    'http': http_port,
                    'udp_imu': udp_imu_port,
                    'udp_video': udp_video_port,
                    'multicast': multicast_group,
                },
                'clients': {
                    'masters': masters,
                    'students': students,
                    'zones': zones,
                    'udp_video_targets': len(self.udp_video_targets),
                    'b2_video_limit': MAX_B2_VIDEO_CLIENTS,
                },
                'workbench': {
                    'schema': WORKBENCH_CLASSROOM_SCHEMA,
                    'session': self.wb_session,
                    'revision': self.wb_revision,
                    'resourceVersion': WORKBENCH_RESOURCE_VERSION,
                    'lab': self.wb_lab,
                    'focusId': self.wb_focus_id,
                    'instruction': self.wb_instruction,
                    'status': self.wb_status,
                    'historySize': len(self.wb_history),
                    'commitsAccepted': self.wb_commits_accepted,
                    'commitsRejected': self.wb_commits_rejected,
                    'bytesBroadcast': self.wb_bytes_broadcast,
                    'lastMessageBytes': self.wb_last_msg_bytes,
                    'droppedClientEvents': self.wb_dropped_events,
                    'resyncSnapshotsSent': self.wb_resync_snapshots,
                },
                'vision': {
                    'schema': VISION_EVENT_SCHEMA,
                    'eventsTotal': self.vision_events_total,
                    'latest': {
                        'id': self.latest_vision['id'],
                        'label': self.latest_vision['label'],
                        'kind': self.latest_vision['kind'],
                        'confidence': self.latest_vision['confidence'],
                    } if self.latest_vision else None,
                },
                'imu_devices': len(self.latest_imu),
                'imu_hz': imu_hz,
                'frames_broadcast': self.frames_broadcast,
                'avg_video_kbps': kbps,
            }

    def _enqueue_workbench(
        self,
        sub: SseSubscriber,
        msg: dict[str, Any],
        encoded_bytes: int,
        snapshot_fallback: dict[str, Any],
    ) -> None:
        """Encola un evento Workbench; si el cliente es lento y rebalsa su cola, lo recupera con 1 instantánea."""
        try:
            sub.out_queue.put_nowait(msg)
            with self._lock:
                self.wb_bytes_broadcast += encoded_bytes
            return
        except queue.Full:
            pass

        # Cliente lento: vaciar deltas atrasados y sustituir por una única instantánea autoritativa
        drained = 0
        kept: list[dict[str, Any]] = []
        while True:
            try:
                old = sub.out_queue.get_nowait()
                if old.get('type') == 'workbench':
                    drained += 1
                else:
                    kept.append(old)
            except queue.Empty:
                break

        resync_msg = {'type': 'workbench', 'id': snapshot_fallback['revision'], 'payload': snapshot_fallback}
        resync_bytes = len(json.dumps(resync_msg, ensure_ascii=False).encode('utf-8'))
        for item in kept[-4:]:
            try:
                sub.out_queue.put_nowait(item)
            except queue.Full:
                break
        try:
            sub.out_queue.put_nowait(resync_msg)
        except queue.Full:
            pass

        sub.dropped_wb_events += max(1, drained)
        sub.resync_snapshots += 1
        with self._lock:
            self.wb_dropped_events += max(1, drained)
            self.wb_resync_snapshots += 1
            self.wb_bytes_broadcast += resync_bytes

    @staticmethod
    def _enqueue(sub: SseSubscriber, msg: dict[str, Any]) -> None:
        # Si la cola del cliente está llena, descartar el mensaje más antiguo (sin retraso acumulativo)
        try:
            sub.out_queue.put_nowait(msg)
        except queue.Full:
            try:
                sub.out_queue.get_nowait()
            except queue.Empty:
                pass
            try:
                sub.out_queue.put_nowait(msg)
            except queue.Full:
                pass
