"""Estación Maestra Parallax XR (Servidor LAN 100% Offline, Python 3 stdlib).

Ejecuta tres canales concurrentes en hilos independientes (arquitectura asíncrona):
1. Servidor HTTP + SSE (`TCP_NODELAY`) sirviendo `CABE_2R_UNC/web/` y API de salón (`/api/*`).
2. Receptor UDP de telemetría IMU (MPU6050 / BNO085 + ToF) a 100-200 Hz (puerto 5005).
3. Difusor UDP / Multicast `PXF1` de cuadros MJPEG compactos (puerto 5006, 239.255.42.1)
   sin buffer acumulativo para lentes ESP32-S3 y Raspberry Pi Zero 2 W.

Uso:
    python3 station/server.py --port 8080 --udp-imu 5005 --udp-video 5006
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import queue
import socket
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

_ROOT = str(Path(__file__).resolve().parent.parent)
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from station.protocol import (
    ClassroomHub,
    MAX_VISION_PAYLOAD_BYTES,
    MAX_WORKBENCH_PAYLOAD_BYTES,
    _validate_json_tree,
    is_valid_session_id,
    pack_mjpeg_udp_chunks,
    parse_imu_packet,
    reject_json_non_finite,
)

MAX_JSON_BODY = 64 * 1024
MAX_FRAME_BODY = 512 * 1024
DEFAULT_MULTICAST = '239.255.42.1'


class ParallaxMasterServer:
    """Orquestador de la Estación Maestra offline (HTTP/SSE + UDP IMU + UDP/Multicast Video)."""

    def __init__(
        self,
        web_root: Path,
        host: str = '0.0.0.0',
        http_port: int = 8080,
        udp_imu_port: int = 5005,
        udp_video_port: int = 5006,
        multicast_group: str = DEFAULT_MULTICAST,
        session_id: str = 'aula-demo-01',
        teacher_token: str | None = None,
    ) -> None:
        self.web_root = web_root.resolve()
        self.host = host
        self.http_port = http_port
        self.udp_imu_port = udp_imu_port
        self.udp_video_port = udp_video_port
        self.multicast_group = multicast_group
        self.hub = ClassroomHub(session_id=session_id, teacher_token=teacher_token)

        self._stop_event = threading.Event()
        self._http_server: ThreadingHTTPServer | None = None
        self._imu_sock: socket.socket | None = None
        self._video_sock: socket.socket | None = None
        self._threads: list[threading.Thread] = []

    def start(self) -> None:
        # 1. Socket UDP receptor de IMU (MPU6050 / BNO085 a 100-200 Hz)
        self._imu_sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self._imu_sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self._imu_sock.bind((self.host, self.udp_imu_port))
        self._imu_sock.settimeout(0.25)
        self.udp_imu_port = self._imu_sock.getsockname()[1]

        # 2. Socket UDP emisor de cuadros MJPEG (Multicast LAN TTL=1 + unicast opcional)
        self._video_sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        try:
            self._video_sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 1)
        except OSError:
            pass

        # 3. Servidor HTTP + SSE con TCP_NODELAY para baja latencia en LAN
        handler_cls = self._build_handler()
        self._http_server = ThreadingHTTPServer((self.host, self.http_port), handler_cls)
        self._http_server.daemon_threads = True
        self.http_port = self._http_server.server_address[1]

        t_imu = threading.Thread(target=self._imu_loop, name='parallax-udp-imu', daemon=True)
        t_http = threading.Thread(target=self._http_server.serve_forever, kwargs={'poll_interval': 0.2}, name='parallax-http', daemon=True)
        t_imu.start()
        t_http.start()
        self._threads = [t_imu, t_http]

    def stop(self) -> None:
        self._stop_event.set()
        if self._http_server is not None:
            self._http_server.shutdown()
            self._http_server.server_close()
            self._http_server = None
        for sock in (self._imu_sock, self._video_sock):
            if sock is not None:
                try:
                    sock.close()
                except OSError:
                    pass
        self._imu_sock = None
        self._video_sock = None
        for t in self._threads:
            t.join(timeout=1.5)
        self._threads.clear()

    def broadcast_mjpeg_frame(self, jpeg_bytes: bytes, zone_id: int = 0) -> int:
        """Trocea y difunde un fotograma JPEG por UDP/Multicast `PXF1` sin buffer acumulativo."""
        if not self._video_sock or not jpeg_bytes:
            return 0
        frame_id = self.hub.record_frame_sent(len(jpeg_bytes))
        chunks = pack_mjpeg_udp_chunks(frame_id, jpeg_bytes, zone_id=zone_id)

        targets = list(self.hub.udp_video_targets)
        if not targets and self.multicast_group:
            targets = [(self.multicast_group, self.udp_video_port)]
        elif self.multicast_group and self.hub.mode in ('A', 'B1'):
            targets.append((self.multicast_group, self.udp_video_port))

        sent_packets = 0
        for dst in targets:
            for chunk in chunks:
                try:
                    self._video_sock.sendto(chunk, dst)
                    sent_packets += 1
                except OSError:
                    # En UDP se descarta en lugar de bloquear o acumular latencia
                    break
        return sent_packets

    def _imu_loop(self) -> None:
        assert self._imu_sock is not None
        while not self._stop_event.is_set():
            try:
                raw, _addr = self._imu_sock.recvfrom(1024)
            except socket.timeout:
                continue
            except OSError:
                break
            sample = parse_imu_packet(raw)
            if sample is not None:
                self.hub.ingest_imu(sample)

    def _build_handler(self) -> type[BaseHTTPRequestHandler]:
        server_ref = self

        class ParallaxHandler(BaseHTTPRequestHandler):
            protocol_version = 'HTTP/1.1'

            def setup(self) -> None:
                super().setup()
                try:
                    self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                    # Protección anti-Slowloris en peticiones HTTP normales (en SSE se controla por cola)
                    self.connection.settimeout(5.0)
                except OSError:
                    pass

            def log_message(self, fmt: str, *args: Any) -> None:
                # Silenciar spam de cada POST/frame; errores críticos siguen visibles
                return

            def _extract_host_name(self, raw_host: str | None) -> str:
                if not raw_host:
                    return ''
                h = raw_host.strip().lower()
                if h.startswith('['):
                    end = h.find(']')
                    return h[:end + 1] if end != -1 else h
                return h.split(':', 1)[0]

            def _check_same_origin(self) -> bool:
                """Bloquea CSRF cross-site y ataques cross-origin en mutaciones POST."""
                sec_site = (self.headers.get('Sec-Fetch-Site') or '').strip().lower()
                if sec_site and sec_site not in ('same-origin', 'none'):
                    return False
                origin = (self.headers.get('Origin') or '').strip()
                if origin:
                    if origin == 'null':
                        return False
                    orig_host = self._extract_host_name(urlparse(origin).netloc)
                    req_host = self._extract_host_name(self.headers.get('Host'))
                    if not orig_host or not req_host or orig_host != req_host:
                        return False
                return True

            def _is_loopback_host_header(self) -> bool:
                """Bloquea DNS Rebinding en claim automático por loopback."""
                req_host = self._extract_host_name(self.headers.get('Host'))
                return req_host in ('127.0.0.1', 'localhost', '[::1]', '::1')

            def _send_json(self, code: int, obj: dict[str, Any]) -> None:
                body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
                self.send_response(code)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(body)))
                self.send_header('Cache-Control', 'no-store')
                self.send_header('X-Content-Type-Options', 'nosniff')
                self.send_header('X-Frame-Options', 'DENY')
                self.send_header('Referrer-Policy', 'no-referrer')
                self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
                self.end_headers()
                self.wfile.write(body)

            def _read_body(self, max_bytes: int) -> bytes | None:
                try:
                    length = int(self.headers.get('Content-Length', '0'))
                except ValueError:
                    return None
                if length <= 0 or length > max_bytes:
                    return None
                return self.rfile.read(length)

            def _parse_strict_json(self, raw: bytes) -> dict[str, Any] | None:
                try:
                    payload = json.loads(raw.decode('utf-8'), parse_constant=reject_json_non_finite)
                    if not isinstance(payload, dict):
                        return None
                    return payload
                except (UnicodeDecodeError, json.JSONDecodeError, ValueError):
                    return None

            def do_GET(self) -> None:
                parsed = urlparse(self.path)
                if parsed.path == '/api/status':
                    status = server_ref.hub.get_status(
                        server_ref.http_port,
                        server_ref.udp_imu_port,
                        server_ref.udp_video_port,
                        server_ref.multicast_group,
                    )
                    self._send_json(200, status)
                    return

                if parsed.path == '/api/vision/latest':
                    self._send_json(200, server_ref.hub.get_latest_vision())
                    return

                if parsed.path == '/api/workbench/snapshot':
                    qs = parse_qs(parsed.query)
                    req_session = (qs.get('session') or [None])[0]
                    if req_session is not None and not is_valid_session_id(req_session):
                        self._send_json(400, {'ok': False, 'error': 'invalid_session'})
                        return
                    snap = server_ref.hub.get_workbench_snapshot(req_session)
                    if snap is None:
                        self._send_json(404, {'ok': False, 'error': 'session_not_found'})
                        return
                    self._send_json(200, snap)
                    return

                if parsed.path == '/api/events':
                    qs = parse_qs(parsed.query)
                    role = (qs.get('role') or ['student'])[0]
                    zone = (qs.get('zone') or ['front'])[0]
                    cid = (qs.get('id') or [f'sse-{int(time.time() * 1000)}'])[0]
                    req_session = (qs.get('session') or [None])[0]
                    if req_session is not None and not is_valid_session_id(req_session):
                        self._send_json(400, {'ok': False, 'error': 'invalid_session'})
                        return

                    # Priorizar Last-Event-ID (reconexión estándar EventSource) sobre query `since`
                    def _parse_rev(v: str | None) -> int | None:
                        if v is None:
                            return None
                        try:
                            n = int(str(v).strip())
                            return n if n >= 0 else None
                        except ValueError:
                            return None

                    hdr_since = _parse_rev(self.headers.get('Last-Event-ID'))
                    qs_since = _parse_rev((qs.get('since') or [None])[0])
                    if hdr_since is not None and qs_since is not None:
                        since_rev: int | None = max(hdr_since, qs_since)
                    else:
                        since_rev = hdr_since if hdr_since is not None else qs_since

                    sub = server_ref.hub.register_sse(
                        cid,
                        role,
                        zone,
                        session=req_session,
                        since_revision=since_rev,
                    )
                    if sub is None:
                        self._send_json(503, {'ok': False, 'error': 'classroom_full'})
                        return

                    try:
                        self.connection.settimeout(None)
                    except OSError:
                        pass

                    self.close_connection = True
                    self.send_response(200)
                    self.send_header('Content-Type', 'text/event-stream; charset=utf-8')
                    self.send_header('Cache-Control', 'no-cache')
                    self.send_header('Connection', 'close')
                    self.send_header('X-Content-Type-Options', 'nosniff')
                    self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
                    self.end_headers()
                    try:
                        while not server_ref._stop_event.is_set() and not sub.closed:
                            try:
                                msg = sub.out_queue.get(timeout=0.5)
                                if msg.get('type') == '_close':
                                    break
                                id_prefix = f"id: {msg['id']}\n" if 'id' in msg else ''
                                line = f"{id_prefix}data: {json.dumps(msg, ensure_ascii=False)}\n\n".encode('utf-8')
                                self.wfile.write(line)
                                self.wfile.flush()
                            except queue.Empty:
                                self.wfile.write(b': keepalive\n\n')
                                self.wfile.flush()
                    except (BrokenPipeError, ConnectionResetError, OSError):
                        pass
                    finally:
                        server_ref.hub.unregister_sse(sub)
                    return

                self._serve_static(parsed.path)

            def do_POST(self) -> None:
                parsed = urlparse(self.path)
                if not self._check_same_origin():
                    self._send_json(403, {'ok': False, 'error': 'cross_origin_blocked'})
                    return

                if parsed.path == '/api/workbench/claim':
                    # Protege contra CSRF simple y DNS rebinding: exige cabecera X-Parallax-Client
                    # y, para claim automático sin token, origen físico loopback + Host loopback.
                    if (self.headers.get('X-Parallax-Client') or '').strip() != 'workbench':
                        self._send_json(403, {'ok': False, 'error': 'missing_client_header'})
                        return
                    provided = self.headers.get('X-Parallax-Teacher-Token')
                    peer_ip = self.client_address[0] if self.client_address else ''
                    is_loopback = peer_ip in ('127.0.0.1', '::1') and self._is_loopback_host_header()
                    if is_loopback or server_ref.hub.verify_teacher_token(provided):
                        self._send_json(200, {
                            'ok': True,
                            'session': server_ref.hub.wb_session,
                            'revision': server_ref.hub.wb_revision,
                            'teacherToken': server_ref.hub.teacher_token,
                        })
                        return
                    self._send_json(403, {'ok': False, 'error': 'teacher_token_required'})
                    return

                if parsed.path == '/api/workbench/commit':
                    ctype = (self.headers.get('Content-Type') or '').lower()
                    if 'application/json' not in ctype:
                        self._send_json(415, {'ok': False, 'error': 'json_content_type_required'})
                        return
                    raw = self._read_body(MAX_WORKBENCH_PAYLOAD_BYTES)
                    if raw is None:
                        self._send_json(400, {'ok': False, 'error': 'invalid_body_or_too_large'})
                        return
                    payload = self._parse_strict_json(raw)
                    if payload is None:
                        self._send_json(400, {'ok': False, 'error': 'invalid_json'})
                        return
                    token = self.headers.get('X-Parallax-Teacher-Token')
                    code, resp = server_ref.hub.commit_workbench(payload, token)
                    self._send_json(code, resp)
                    return

                if parsed.path == '/api/vision/event':
                    ctype = (self.headers.get('Content-Type') or '').lower()
                    if 'application/json' not in ctype:
                        self._send_json(415, {'ok': False, 'error': 'json_content_type_required'})
                        return
                    provided = self.headers.get('X-Parallax-Teacher-Token')
                    peer_ip = self.client_address[0] if self.client_address else ''
                    is_local_bridge = peer_ip in ('127.0.0.1', '::1') and self._is_loopback_host_header()
                    if not (is_local_bridge or server_ref.hub.verify_teacher_token(provided)):
                        self._send_json(403, {'ok': False, 'error': 'unauthorized_vision_sender'})
                        return
                    raw = self._read_body(MAX_VISION_PAYLOAD_BYTES)
                    if raw is None:
                        self._send_json(400, {'ok': False, 'error': 'invalid_body_or_too_large'})
                        return
                    payload = self._parse_strict_json(raw)
                    if payload is None:
                        self._send_json(400, {'ok': False, 'error': 'invalid_json'})
                        return
                    code, resp = server_ref.hub.ingest_vision(payload)
                    self._send_json(code, resp)
                    return

                if parsed.path == '/api/state':
                    ctype = (self.headers.get('Content-Type') or '').lower()
                    if 'application/json' not in ctype:
                        self._send_json(415, {'ok': False, 'error': 'json_content_type_required'})
                        return
                    raw = self._read_body(MAX_JSON_BODY)
                    if raw is None:
                        self._send_json(400, {'ok': False, 'error': 'invalid_body'})
                        return
                    payload = self._parse_strict_json(raw)
                    if payload is None or not _validate_json_tree(payload):
                        self._send_json(400, {'ok': False, 'error': 'invalid_json'})
                        return
                    merged = server_ref.hub.update_state(payload)
                    self._send_json(200, {'ok': True, 'mode': merged['mode']})
                    return

                if parsed.path == '/api/imu':
                    raw = self._read_body(MAX_JSON_BODY)
                    if raw is None:
                        self._send_json(400, {'ok': False, 'error': 'invalid_body'})
                        return
                    sample = parse_imu_packet(raw)
                    if sample is None:
                        self._send_json(400, {'ok': False, 'error': 'invalid_imu'})
                        return
                    server_ref.hub.ingest_imu(sample)
                    self._send_json(200, {'ok': True})
                    return

                if parsed.path == '/api/frame':
                    raw = self._read_body(MAX_FRAME_BODY)
                    if raw is None:
                        self._send_json(400, {'ok': False, 'error': 'invalid_frame'})
                        return
                    qs = parse_qs(parsed.query)
                    try:
                        zone_id = int((qs.get('zone') or ['0'])[0]) & 0xFF
                    except ValueError:
                        zone_id = 0
                    packets = server_ref.broadcast_mjpeg_frame(raw, zone_id=zone_id)
                    self._send_json(200, {'ok': True, 'udp_packets': packets})
                    return

                self._send_json(404, {'ok': False, 'error': 'not_found'})

            def _serve_static(self, req_path: str) -> None:
                rel = req_path.lstrip('/') or 'holo.html'
                target = (server_ref.web_root / rel).resolve()
                # Protección estricta contra path traversal
                if not target.is_relative_to(server_ref.web_root) or not target.is_file():
                    self._send_json(404, {'ok': False, 'error': 'file_not_found'})
                    return
                ctype, _ = mimetypes.guess_type(target.name)
                if target.suffix == '.mjs':
                    ctype = 'application/javascript; charset=utf-8'
                elif target.suffix == '.webmanifest':
                    ctype = 'application/manifest+json; charset=utf-8'
                elif target.suffix == '.glb':
                    ctype = 'model/gltf-binary'
                elif not ctype:
                    ctype = 'application/octet-stream'

                data = target.read_bytes()
                self.send_response(200)
                self.send_header('Content-Type', ctype)
                self.send_header('Content-Length', str(len(data)))
                self.send_header('X-Content-Type-Options', 'nosniff')
                self.send_header('X-Frame-Options', 'DENY')
                self.send_header('Referrer-Policy', 'no-referrer')
                self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
                self.end_headers()
                self.wfile.write(data)

        return ParallaxHandler


def main() -> None:
    parser = argparse.ArgumentParser(description='Estación Maestra Parallax XR (LAN Offline + UDP IMU/MJPEG)')
    parser.add_argument('--host', default='0.0.0.0', help='Interfaz de escucha (por defecto 0.0.0.0)')
    parser.add_argument('--port', type=int, default=8080, help='Puerto HTTP/SSE para web y clientes híbridos')
    parser.add_argument('--udp-imu', type=int, default=5005, help='Puerto UDP receptor de sensores IMU (100-200 Hz)')
    parser.add_argument('--udp-video', type=int, default=5006, help='Puerto UDP/Multicast para difusión MJPEG PXF1')
    parser.add_argument('--multicast', default=DEFAULT_MULTICAST, help='Grupo Multicast IPv4 para Modos A/B1')
    parser.add_argument('--session', default='aula-demo-01', help='Identificador de sesión del Aula Workbench')
    parser.add_argument('--teacher-token', default=None, help='Token opcional del docente para autorizar commits LAN')
    parser.add_argument(
        '--web-root',
        type=Path,
        default=Path(__file__).resolve().parent.parent / 'CABE_2R_UNC' / 'web',
        help='Carpeta pública estática de Parallax',
    )
    args = parser.parse_args()

    srv = ParallaxMasterServer(
        web_root=args.web_root,
        host=args.host,
        http_port=args.port,
        udp_imu_port=args.udp_imu,
        udp_video_port=args.udp_video,
        multicast_group=args.multicast,
        session_id=args.session,
        teacher_token=args.teacher_token,
    )
    srv.start()
    print(f'Parallax Estación Maestra activa en http://127.0.0.1:{srv.http_port}/holo.html?lab=network&view=workbench&role=master')
    print(f'  · Alumnos / Lentes (Híbrido): http://<IP_LOCAL>:{srv.http_port}/holo.html?lab=network&view=workbench&role=student')
    print(f'  · Sesión Workbench:           {srv.hub.wb_session} (token docente LAN: {srv.hub.teacher_token})')
    print(f'  · UDP IMU (MPU6050/BNO085):   puerto {srv.udp_imu_port}')
    print(f'  · UDP MJPEG (ESP32-S3):       {srv.multicast_group}:{srv.udp_video_port}')
    print('Presiona Ctrl+C para detener.')
    try:
        while True:
            time.sleep(1.0)
    except KeyboardInterrupt:
        print('\nDeteniendo Estación Maestra...')
    finally:
        srv.stop()


if __name__ == '__main__':
    main()
