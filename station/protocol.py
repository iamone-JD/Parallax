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

import json
import math
import queue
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
    out_queue: queue.Queue = field(default_factory=lambda: queue.Queue(maxsize=24))
    connected_at: float = field(default_factory=time.time)


class ClassroomHub:
    """Núcleo thread-safe de la Estación Maestra Parallax (Modos A, B1, B2 y telemetría LAN)."""

    def __init__(self) -> None:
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

    def register_sse(self, client_id: str, role: str, zone: str) -> SseSubscriber:
        clean_role = role if role in ('master', 'student') else 'student'
        clean_zone = zone if zone in VALID_ZONES else 'front'
        sub = SseSubscriber(client_id=client_id[:32], role=clean_role, zone=clean_zone)
        with self._lock:
            self.subscribers[sub.client_id] = sub
            initial = {'type': 'state', 'payload': dict(self.latest_state)}
        self._enqueue(sub, initial)
        return sub

    def unregister_sse(self, client_id: str) -> None:
        with self._lock:
            self.subscribers.pop(client_id, None)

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
                'imu_devices': len(self.latest_imu),
                'imu_hz': imu_hz,
                'frames_broadcast': self.frames_broadcast,
                'avg_video_kbps': kbps,
            }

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
