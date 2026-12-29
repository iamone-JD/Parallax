"""Pruebas automatizadas de la Estación Maestra Parallax OST (protocolos UDP, Classroom y loopback).

Compatible tanto con ejecución directa (`python3 tests/test_station.py`) como con descubrimiento
estándar (`python3 -m unittest discover -s tests -p "test_station.py"`).
"""

from __future__ import annotations

import json
import socket
import sys
import tempfile
import threading
import time
import tracemalloc
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from hardware.ost_glasses.pi_zero_client.client_pi import build_hybrid_url
from station.hand_bridge import detect_pinch_from_landmarks, select_active_hand, validate_palm_landmarks
from station.vision_bridge import build_vision_event, load_template_manifest, post_vision_event, score_orb_homography_match
from station.protocol import (
    ClassroomHub,
    ComplementaryImuFilter,
    MAX_B2_VIDEO_CLIENTS,
    MAX_SSE_CLIENTS,
    MjpegUdpReassembler,
    WORKBENCH_CLASSROOM_SCHEMA,
    pack_imu_binary,
    pack_mjpeg_udp_chunks,
    parse_imu_packet,
)
from station.server import ParallaxMasterServer


class TestParallaxMasterStation(unittest.TestCase):
    def test_imu_protocol_and_filter(self) -> None:
        pkt = pack_imu_binary(7, 42.5, -12.25, 3.0, 380.0)
        self.assertEqual(len(pkt), 24)
        parsed = parse_imu_packet(pkt)
        self.assertIsNotNone(parsed)
        self.assertEqual(parsed['id'], 'glass-7')
        self.assertAlmostEqual(parsed['yaw'], 42.5, places=3)
        self.assertEqual(parsed['format'], 'binary')
        self.assertAlmostEqual(parsed['tof_mm'], 380.0, places=1)

        js_parsed = parse_imu_packet(json.dumps({'id': 'pi-1', 'yaw': -90, 'pitch': 5, 'roll': 1, 'tof_mm': 510}).encode())
        self.assertIsNotNone(js_parsed)
        self.assertEqual(js_parsed['id'], 'pi-1')
        self.assertEqual(js_parsed['yaw'], -90.0)
        self.assertIsNone(parse_imu_packet(b'bad-packet'))
        self.assertIsNone(parse_imu_packet(pack_imu_binary(1, float('nan'), 0, 0, 400)))

        filt = ComplementaryImuFilter(alpha=0.95)
        pose = filt.update(0.0, 0.0, 1.0, 0.0, 0.0, 90.0, 0.1)
        self.assertAlmostEqual(pose['yaw'], 9.0, delta=0.1)

    def test_mjpeg_udp_zero_lag_reassembly(self) -> None:
        jpeg_1 = b'\xff\xd8' + (b'A' * 3600) + b'\xff\xd9'
        jpeg_2 = b'\xff\xd8' + (b'B' * 4100) + b'\xff\xd9'
        chunks_1 = pack_mjpeg_udp_chunks(1, jpeg_1, zone_id=1)
        chunks_2 = pack_mjpeg_udp_chunks(2, jpeg_2, zone_id=1)
        self.assertEqual(len(chunks_1), 4)
        self.assertEqual(len(chunks_2), 4)

        reasm = MjpegUdpReassembler()
        self.assertIsNone(reasm.feed(chunks_1[0]))
        res = None
        for ch in chunks_2:
            res = reasm.feed(ch)
        self.assertIsNotNone(res)
        fid, zid, data = res
        self.assertEqual((fid, zid, data), (2, 1, jpeg_2))
        self.assertEqual(reasm.dropped_frames, 1)
        self.assertEqual(reasm.completed_frames, 1)
        self.assertIsNone(reasm.feed(chunks_1[1]))

    def test_classroom_hub_policies(self) -> None:
        hub = ClassroomHub()
        sub_s = hub.register_sse('stu-1', 'student', 'left')
        first = sub_s.out_queue.get_nowait()
        self.assertEqual(first['type'], 'state')

        hub.ingest_imu({'id': 'glass-1', 'yaw': 30, 'pitch': 0, 'roll': 0, 'tof_mm': 400})
        self.assertTrue(sub_s.out_queue.empty())

        hub.update_state({'mode': 'B2', 'lab': 'network'})
        st_msg = sub_s.out_queue.get_nowait()
        self.assertEqual(st_msg['payload']['mode'], 'B2')

        hub.ingest_imu({'id': 'glass-1', 'yaw': 45, 'pitch': -5, 'roll': 0, 'tof_mm': 390})
        imu_msg = sub_s.out_queue.get_nowait()
        self.assertEqual(imu_msg['type'], 'imu')
        self.assertEqual(imu_msg['payload']['yaw'], 45)

        for i in range(MAX_B2_VIDEO_CLIENTS):
            self.assertTrue(hub.register_udp_target('127.0.0.1', 6100 + i))
        self.assertFalse(hub.register_udp_target('127.0.0.1', 6999))

    def test_hand_bridge_and_pi_helpers(self) -> None:
        lm = [(0.5, 0.5)] * 21
        lm[4] = (0.40, 0.40)
        lm[8] = (0.42, 0.41)
        g = detect_pinch_from_landmarks(lm)
        self.assertTrue(g['pinching'])
        self.assertFalse(validate_palm_landmarks(lm))

        # Mano anatómicamente válida a escala real
        valid_lm = [(0.5, 0.5)] * 21
        valid_lm[0] = (0.50, 0.72)
        valid_lm[5] = (0.44, 0.54)
        valid_lm[9] = (0.50, 0.52)
        valid_lm[13] = (0.54, 0.54)
        valid_lm[17] = (0.58, 0.58)
        valid_lm[4] = (0.45, 0.48)
        valid_lm[8] = (0.46, 0.49)
        self.assertTrue(validate_palm_landmarks(valid_lm))
        self.assertTrue(detect_pinch_from_landmarks(valid_lm)['pinching'])

        # Multi-mano: si la mano 0 está cerrada en el borde (teléfono) y la mano 1 está abierta en el centro, elige mano 1
        edge_closed = [(0.12, 0.72)] * 21
        edge_closed[0] = (0.12, 0.84)
        edge_closed[5] = (0.07, 0.68)
        edge_closed[9] = (0.12, 0.66)
        edge_closed[13] = (0.16, 0.68)
        edge_closed[17] = (0.19, 0.72)
        for tip_i, mcp_i in ((8, 5), (12, 9), (16, 13), (20, 17)):
            edge_closed[tip_i] = (edge_closed[mcp_i][0], edge_closed[mcp_i][1] + 0.01)

        center_open = [(0.52, 0.55)] * 21
        center_open[0] = (0.52, 0.72)
        center_open[5] = (0.46, 0.54)
        center_open[9] = (0.52, 0.52)
        center_open[13] = (0.56, 0.54)
        center_open[17] = (0.60, 0.58)
        center_open[8] = (0.45, 0.34)
        center_open[12] = (0.52, 0.31)
        center_open[16] = (0.57, 0.35)
        center_open[20] = (0.62, 0.41)

        chosen = select_active_hand([edge_closed, center_open])
        self.assertIs(chosen, center_open)
        self.assertIs(select_active_hand([lm, center_open]), center_open)

        url = build_hybrid_url('192.168.1.10', 8080, 'network', 'left', 'ips_240x240')
        self.assertIn('role=student', url)
        self.assertIn('zone=left', url)
        self.assertIn('mirror=1', url)

    def test_master_server_loopback_end_to_end(self) -> None:
        web_root = ROOT / 'CABE_2R_UNC' / 'web'
        srv = ParallaxMasterServer(
            web_root=web_root,
            host='127.0.0.1',
            http_port=0,
            udp_imu_port=0,
            udp_video_port=0,
            multicast_group='',
        )
        srv.start()
        rx_sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        rx_sock.bind(('127.0.0.1', 0))
        rx_sock.settimeout(2.0)
        rx_port = rx_sock.getsockname()[1]
        srv.hub.register_udp_target('127.0.0.1', rx_port)

        try:
            base = f'http://127.0.0.1:{srv.http_port}'
            with urllib.request.urlopen(f'{base}/api/status', timeout=2.0) as resp:
                status = json.loads(resp.read().decode('utf-8'))
                self.assertEqual(status['schema'], 'parallax.station.v1')
                self.assertEqual(status['mode'], 'A')

            traversal_blocked = False
            try:
                urllib.request.urlopen(f'{base}/../registro.csv', timeout=2.0)
            except urllib.error.HTTPError as e:
                traversal_blocked = e.code == 404
                e.close()
            self.assertTrue(traversal_blocked)

            req_state = urllib.request.Request(
                f'{base}/api/state',
                data=json.dumps({'mode': 'B2', 'lab': 'network'}).encode('utf-8'),
                headers={'Content-Type': 'application/json'},
                method='POST',
            )
            with urllib.request.urlopen(req_state, timeout=2.0) as resp:
                self.assertEqual(json.loads(resp.read().decode('utf-8'))['mode'], 'B2')

            tx_imu = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            tx_imu.sendto(pack_imu_binary(9, 25.0, -4.0, 0.5, 410.0), ('127.0.0.1', srv.udp_imu_port))
            tx_imu.close()
            time.sleep(0.08)
            with urllib.request.urlopen(f'{base}/api/status', timeout=2.0) as resp:
                st2 = json.loads(resp.read().decode('utf-8'))
                self.assertEqual(st2['imu_devices'], 1)

            fake_jpeg = b'\xff\xd8' + bytes(range(256)) * 18 + b'\xff\xd9'
            req_frame = urllib.request.Request(
                f'{base}/api/frame?zone=2',
                data=fake_jpeg,
                headers={'Content-Type': 'image/jpeg'},
                method='POST',
            )
            with urllib.request.urlopen(req_frame, timeout=2.0) as resp:
                fr_res = json.loads(resp.read().decode('utf-8'))
                self.assertTrue(fr_res['ok'])
                self.assertGreaterEqual(fr_res['udp_packets'], 4)

            reasm = MjpegUdpReassembler()
            assembled = None
            for _ in range(fr_res['udp_packets']):
                dgram, _ = rx_sock.recvfrom(2048)
                assembled = reasm.feed(dgram)
            self.assertIsNotNone(assembled)
            self.assertEqual(assembled[1], 2)
            self.assertEqual(assembled[2], fake_jpeg)
        finally:
            rx_sock.close()
            srv.stop()

    def _post_json(self, url: str, body: dict, headers: dict[str, str] | None = None) -> tuple[int, dict]:
        hdrs = {'Content-Type': 'application/json'}
        if headers:
            hdrs.update(headers)
        req = urllib.request.Request(
            url,
            data=json.dumps(body).encode('utf-8'),
            headers=hdrs,
            method='POST',
        )
        try:
            with urllib.request.urlopen(req, timeout=3.0) as resp:
                return resp.status, json.loads(resp.read().decode('utf-8'))
        except urllib.error.HTTPError as e:
            raw = e.read().decode('utf-8')
            e.close()
            return e.code, json.loads(raw) if raw else {}

    def _start_sse_reader(
        self,
        url: str,
        stop_ev: threading.Event,
        out_events: list[dict],
        headers: dict[str, str] | None = None,
    ) -> tuple[threading.Thread, threading.Event]:
        ready = threading.Event()

        def worker() -> None:
            req = urllib.request.Request(url, headers=headers or {})
            try:
                with urllib.request.urlopen(req, timeout=4.0) as resp:
                    ready.set()
                    while not stop_ev.is_set():
                        raw_line = resp.readline()
                        if not raw_line:
                            break
                        line = raw_line.decode('utf-8', errors='replace').strip()
                        if line.startswith('data: '):
                            try:
                                out_events.append(json.loads(line[6:]))
                            except json.JSONDecodeError:
                                pass
            except OSError:
                ready.set()

        t = threading.Thread(target=worker, daemon=True)
        t.start()
        ready.wait(timeout=2.5)
        return t, ready

    def test_workbench_classroom_sync_auth_and_recovery(self) -> None:
        web_root = ROOT / 'CABE_2R_UNC' / 'web'
        srv = ParallaxMasterServer(
            web_root=web_root,
            host='127.0.0.1',
            http_port=0,
            udp_imu_port=0,
            udp_video_port=0,
            multicast_group='',
            session_id='aula-test-01',
            teacher_token='docente-secreto-2026',
        )
        srv.start()
        stop_ev = threading.Event()
        s1_events: list[dict] = []
        s2_events: list[dict] = []
        threads: list[threading.Thread] = []

        try:
            base = f'http://127.0.0.1:{srv.http_port}'

            # 1. Escritura sin token docente -> 403 y revisión sigue en 0
            code_unauth, _ = self._post_json(f'{base}/api/workbench/commit', {
                'schema': WORKBENCH_CLASSROOM_SCHEMA,
                'session': 'aula-test-01',
                'baseRevision': 0,
                'lab': 'network',
                'type': 'snapshot',
                'payload': {'snapshot': {'schema': 'parallax.workbench.network.v1', 'cables': {'c1': 'P01'}}},
            })
            self.assertEqual(code_unauth, 403)
            self.assertEqual(srv.hub.wb_revision, 0)

            # 2. Reclamar token desde loopback (PC Maestra) con cabecera anti-CSRF
            code_claim, claim = self._post_json(
                f'{base}/api/workbench/claim',
                {},
                {'X-Parallax-Client': 'workbench'},
            )
            self.assertEqual(code_claim, 200)
            self.assertEqual(claim['teacherToken'], 'docente-secreto-2026')
            auth = {'X-Parallax-Teacher-Token': claim['teacherToken']}

            # 3. Rechazar operaciones inválidas/rechazadas o inseguras (nunca incrementan revisión)
            for bad_body in (
                {
                    'schema': WORKBENCH_CLASSROOM_SCHEMA,
                    'session': 'aula-test-01',
                    'baseRevision': 0,
                    'lab': 'network',
                    'type': 'delta',
                    'payload': {'rejected': True, 'status': 'PORT_OCCUPIED'},
                },
                {
                    'schema': WORKBENCH_CLASSROOM_SCHEMA,
                    'session': 'aula-test-01',
                    'baseRevision': 0,
                    'lab': 'network',
                    'type': 'delta',
                    'payload': {'focusId': '../etc/passwd', 'status': 'OK'},
                },
                {
                    'schema': WORKBENCH_CLASSROOM_SCHEMA,
                    'session': 'aula-test-01',
                    'baseRevision': 0,
                    'lab': 'network',
                    'type': 'delta',
                    'payload': {'instruction': 'javascript:alert(1)', 'status': 'OK'},
                },
            ):
                bad_code, _ = self._post_json(f'{base}/api/workbench/commit', bad_body, auth)
                self.assertEqual(bad_code, 400)
            self.assertEqual(srv.hub.wb_revision, 0)

            # 4. Conectar 2 alumnos SSE concurrentes
            t1, _ = self._start_sse_reader(f'{base}/api/events?role=student&id=alu-1&session=aula-test-01', stop_ev, s1_events)
            t2, _ = self._start_sse_reader(f'{base}/api/events?role=student&id=alu-2&session=aula-test-01', stop_ev, s2_events)
            threads.extend([t1, t2])
            time.sleep(0.08)

            # Rev 1 (snapshot inicial)
            c1, r1 = self._post_json(f'{base}/api/workbench/commit', {
                'schema': WORKBENCH_CLASSROOM_SCHEMA,
                'session': 'aula-test-01',
                'baseRevision': 0,
                'lab': 'network',
                'type': 'snapshot',
                'payload': {
                    'snapshot': {'schema': 'parallax.workbench.network.v1', 'ports': {'sw1:eth2': 'cable-2'}},
                    'focusId': 'sw1:eth1',
                    'instruction': 'Banco pre-cableado',
                    'status': 'LINK_UP',
                },
            }, auth)
            self.assertEqual(c1, 200)
            self.assertEqual(r1['revision'], 1)

            # Rev 2 (delta: desconectar P02)
            c2, r2 = self._post_json(f'{base}/api/workbench/commit', {
                'schema': WORKBENCH_CLASSROOM_SCHEMA,
                'session': 'aula-test-01',
                'baseRevision': 1,
                'lab': 'network',
                'type': 'delta',
                'payload': {
                    'delta': {'ports': {'sw1:eth2': None}},
                    'focusId': 'sw1:eth2',
                    'instruction': 'Reconecta el extremo libre en P02',
                    'status': 'LINK_DOWN',
                },
            }, auth)
            self.assertEqual(c2, 200)
            self.assertEqual(r2['revision'], 2)

            # BaseRevision desactualizada -> 409 Conflict (no publica ni incrementa revisión)
            c_stale, r_stale = self._post_json(f'{base}/api/workbench/commit', {
                'schema': WORKBENCH_CLASSROOM_SCHEMA,
                'session': 'aula-test-01',
                'baseRevision': 1,
                'lab': 'network',
                'type': 'delta',
                'payload': {'focusId': 'sw1:eth1', 'status': 'OK'},
            }, auth)
            self.assertEqual(c_stale, 409)
            self.assertEqual(r_stale['revision'], 2)

            # Rev 3 (Deshacer genera una revisión NUEVA = 3, nunca retrocede)
            c3, r3 = self._post_json(f'{base}/api/workbench/commit', {
                'schema': WORKBENCH_CLASSROOM_SCHEMA,
                'session': 'aula-test-01',
                'baseRevision': 2,
                'lab': 'network',
                'type': 'delta',
                'payload': {
                    'delta': {'ports': {'sw1:eth2': 'cable-2'}},
                    'focusId': 'sw1:eth2',
                    'instruction': 'Deshacer: P02 reconectado',
                    'status': 'UNDO',
                },
            }, auth)
            self.assertEqual(c3, 200)
            self.assertEqual(r3['revision'], 3)

            # Esperar recepción en ambos clientes SSE
            deadline = time.time() + 2.5
            while time.time() < deadline:
                wb1 = [e['payload']['revision'] for e in s1_events if e.get('type') == 'workbench']
                wb2 = [e['payload']['revision'] for e in s2_events if e.get('type') == 'workbench']
                if wb1 == [1, 2, 3] and wb2 == [1, 2, 3]:
                    break
                time.sleep(0.02)
            self.assertEqual([e['payload']['revision'] for e in s1_events if e.get('type') == 'workbench'], [1, 2, 3])
            self.assertEqual([e['payload']['revision'] for e in s2_events if e.get('type') == 'workbench'], [1, 2, 3])

            # 5. Recuperación por instantánea HTTP y reproducción por Last-Event-ID / since sin duplicados
            with urllib.request.urlopen(f'{base}/api/workbench/snapshot?session=aula-test-01', timeout=2.0) as resp:
                snap = json.loads(resp.read().decode('utf-8'))
                self.assertEqual(snap['revision'], 3)
                self.assertEqual(snap['payload']['snapshot']['ports']['sw1:eth2'], 'cable-2')

            # Sesión ajena -> 404
            foreign_404 = False
            try:
                urllib.request.urlopen(f'{base}/api/workbench/snapshot?session=otra-sesion', timeout=2.0)
            except urllib.error.HTTPError as e:
                foreign_404 = e.code == 404
                e.close()
            self.assertTrue(foreign_404)

            # Reconexión con Last-Event-ID=1 reproduce exactamente [2, 3] sin duplicar rev 1
            replay_events: list[dict] = []
            t_rep, _ = self._start_sse_reader(
                f'{base}/api/events?role=student&id=alu-replay&session=aula-test-01',
                stop_ev,
                replay_events,
                headers={'Last-Event-ID': '1'},
            )
            threads.append(t_rep)
            deadline = time.time() + 1.5
            while time.time() < deadline:
                revs = [e['payload']['revision'] for e in replay_events if e.get('type') == 'workbench']
                if revs == [2, 3]:
                    break
                time.sleep(0.02)
            self.assertEqual([e['payload']['revision'] for e in replay_events if e.get('type') == 'workbench'], [2, 3])

            # 6. Cliente lento (cola acotada rebalsada) se recupera con 1 instantánea autoritativa
            slow_sub = srv.hub.register_sse('slow-client', 'student', 'front', session='aula-test-01')
            # Llenar cola sin leer y emitir ráfaga de 30 revisiones
            for step in range(30):
                cur = srv.hub.wb_revision
                code_b, _ = srv.hub.commit_workbench({
                    'schema': WORKBENCH_CLASSROOM_SCHEMA,
                    'session': 'aula-test-01',
                    'baseRevision': cur,
                    'lab': 'network',
                    'type': 'delta',
                    'payload': {'focusId': 'sw1:eth1', 'instruction': f'Paso {step}', 'status': 'OK'},
                }, 'docente-secreto-2026')
                self.assertEqual(code_b, 200)
            self.assertGreaterEqual(slow_sub.resync_snapshots, 1)
            self.assertLessEqual(slow_sub.out_queue.qsize(), 24)
            # La cola del cliente lento comienza con la instantánea de recuperación y continúa contigua hasta la revisión actual
            queued_wb = []
            while not slow_sub.out_queue.empty():
                item = slow_sub.out_queue.get_nowait()
                if item.get('type') == 'workbench':
                    queued_wb.append(item['payload'])
            self.assertGreaterEqual(len(queued_wb), 1)
            self.assertEqual(queued_wb[0]['type'], 'snapshot')
            self.assertEqual(queued_wb[-1]['revision'], srv.hub.wb_revision)
            for idx_q in range(1, len(queued_wb)):
                self.assertEqual(queued_wb[idx_q]['baseRevision'], queued_wb[idx_q - 1]['revision'])
            srv.hub.unregister_sse('slow-client')
        finally:
            stop_ev.set()
            srv.stop()
            for t in threads:
                t.join(timeout=1.5)

    def test_workbench_classroom_scale_2_and_25_clients(self) -> None:
        """Ensayo de escala exigido en Sección 6: 2 clientes y 25 clientes SSE concurrentes."""
        web_root = ROOT / 'CABE_2R_UNC' / 'web'
        token = 'scale-bench-token-2026'
        metrics_report: dict[str, dict[str, float | int]] = {}

        for n_clients in (2, 25):
            tracemalloc.start()
            srv = ParallaxMasterServer(
                web_root=web_root,
                host='127.0.0.1',
                http_port=0,
                udp_imu_port=0,
                udp_video_port=0,
                multicast_group='',
                session_id=f'aula-scale-{n_clients}',
                teacher_token=token,
            )
            srv.start()
            stop_ev = threading.Event()
            client_buckets: list[list[dict]] = [[] for _ in range(n_clients)]
            threads: list[threading.Thread] = []
            try:
                base = f'http://127.0.0.1:{srv.http_port}'
                for idx in range(n_clients):
                    t, _ = self._start_sse_reader(
                        f'{base}/api/events?role=student&id=stu-{idx}&session=aula-scale-{n_clients}',
                        stop_ev,
                        client_buckets[idx],
                    )
                    threads.append(t)

                # Esperar registro de todos los clientes SSE
                wait_reg = time.time() + 3.0
                while time.time() < wait_reg and len(srv.hub.subscribers) < n_clients:
                    time.sleep(0.02)
                self.assertEqual(len(srv.hub.subscribers), n_clients)

                auth = {'X-Parallax-Teacher-Token': token}
                t0 = time.perf_counter()
                msg_sizes: list[int] = []
                total_revs = 12
                for rev in range(total_revs):
                    is_first = rev == 0
                    body = {
                        'schema': WORKBENCH_CLASSROOM_SCHEMA,
                        'session': f'aula-scale-{n_clients}',
                        'baseRevision': rev,
                        'lab': 'network' if rev < 8 else ('atom' if rev < 10 else 'arm'),
                        'type': 'snapshot' if (is_first or rev in (8, 10)) else 'delta',
                        'payload': (
                            {
                                'snapshot': {'schema': f'parallax.workbench.rev.{rev}', 'step': rev, 'ok': True},
                                'focusId': 'sw1:eth2' if rev < 8 else ('atom.nucleus' if rev < 10 else 'robot.gripper'),
                                'instruction': f'Paso guiado #{rev + 1}',
                                'status': 'OK',
                            }
                            if (is_first or rev in (8, 10))
                            else {
                                'delta': {'step': rev},
                                'focusId': 'sw1:eth2',
                                'instruction': f'Delta #{rev + 1}',
                                'status': 'LINK_DOWN' if rev == 3 else 'OK',
                            }
                        ),
                    }
                    code, resp = self._post_json(f'{base}/api/workbench/commit', body, auth)
                    self.assertEqual(code, 200)
                    msg_sizes.append(len(json.dumps(resp['envelope']).encode('utf-8')))

                # Esperar entrega completa en los N clientes
                deadline = time.time() + 5.0
                while time.time() < deadline:
                    done = sum(
                        1 for b in client_buckets
                        if len([e for e in b if e.get('type') == 'workbench']) >= total_revs
                    )
                    if done == n_clients:
                        break
                    time.sleep(0.02)
                elapsed_s = max(0.001, time.perf_counter() - t0)

                # Medir tiempo de recuperación por instantánea ante hueco simulado
                rec_t0 = time.perf_counter()
                with urllib.request.urlopen(f'{base}/api/workbench/snapshot?session=aula-scale-{n_clients}', timeout=2.0) as resp:
                    rec_snap = json.loads(resp.read().decode('utf-8'))
                recovery_ms = round((time.perf_counter() - rec_t0) * 1000.0, 2)
                self.assertEqual(rec_snap['revision'], total_revs)

                for idx, bucket in enumerate(client_buckets):
                    revs = [e['payload']['revision'] for e in bucket if e.get('type') == 'workbench']
                    self.assertEqual(revs, list(range(1, total_revs + 1)), f'Cliente {idx} ({n_clients}c) perdió revisiones: {revs}')

                with urllib.request.urlopen(f'{base}/api/status', timeout=2.0) as resp:
                    st = json.loads(resp.read().decode('utf-8'))
                wb_st = st['workbench']
                _cur_mem, peak_mem = tracemalloc.get_traced_memory()
                metrics_report[f'{n_clients}_clients'] = {
                    'avg_msg_bytes': round(sum(msg_sizes) / len(msg_sizes), 1),
                    'max_msg_bytes': max(msg_sizes),
                    'bytes_per_sec': round(wb_st['bytesBroadcast'] / elapsed_s, 1),
                    'dropped_revisions': wb_st['droppedClientEvents'],
                    'recovery_ms': recovery_ms,
                    'peak_kb': round(peak_mem / 1024.0, 1),
                }
                self.assertEqual(wb_st['droppedClientEvents'], 0)
                self.assertLess(max(msg_sizes), 2048)
            finally:
                stop_ev.set()
                srv.stop()
                for t in threads:
                    t.join(timeout=1.5)
                tracemalloc.stop()

        print(f'[METRICS] Workbench Aula HTTP/SSE escala: {json.dumps(metrics_report)}')

    def test_security_concurrency_and_adversarial_edge_cases(self) -> None:
        """Pruebas adversarias: CSRF, DNS rebinding, NaN JSON, control chars, carrera client_id y tope SSE."""
        web_root = ROOT / 'CABE_2R_UNC' / 'web'
        token = 'adversarial-secret-2026'
        srv = ParallaxMasterServer(
            web_root=web_root,
            host='127.0.0.1',
            http_port=0,
            udp_imu_port=0,
            udp_video_port=0,
            multicast_group='',
            session_id='aula-sec-01',
            teacher_token=token,
        )
        srv.start()
        stop_ev = threading.Event()
        threads: list[threading.Thread] = []
        try:
            base = f'http://127.0.0.1:{srv.http_port}'
            auth = {'X-Parallax-Teacher-Token': token}

            # 1. Anti-CSRF / Cross-Origin / DNS Rebinding en claim y commit
            c_nohdr, _ = self._post_json(f'{base}/api/workbench/claim', {})
            self.assertEqual(c_nohdr, 403)

            c_cors, _ = self._post_json(
                f'{base}/api/workbench/claim',
                {},
                {'X-Parallax-Client': 'workbench', 'Origin': 'https://evil.example'},
            )
            self.assertEqual(c_cors, 403)

            c_sfs, _ = self._post_json(
                f'{base}/api/workbench/claim',
                {},
                {'X-Parallax-Client': 'workbench', 'Sec-Fetch-Site': 'cross-site'},
            )
            self.assertEqual(c_sfs, 403)

            # DNS Rebinding: Host atacante apuntando a 127.0.0.1 sin token -> 403
            c_rebind, _ = self._post_json(
                f'{base}/api/workbench/claim',
                {},
                {'X-Parallax-Client': 'workbench', 'Host': f'evil.local:{srv.http_port}'},
            )
            self.assertEqual(c_rebind, 403)

            # Content-Type text/plain (CSRF simple no-cors) en commit -> 415
            req_plain = urllib.request.Request(
                f'{base}/api/workbench/commit',
                data=b'{"schema":"parallax.workbench.classroom.v1"}',
                headers={'Content-Type': 'text/plain', 'X-Parallax-Teacher-Token': token},
                method='POST',
            )
            with self.assertRaises(urllib.error.HTTPError) as ctx_415:
                urllib.request.urlopen(req_plain, timeout=2.0)
            self.assertEqual(ctx_415.exception.code, 415)
            ctx_415.exception.close()

            # 2. JSON con NaN/Infinity, control chars, profundidad excesiva y >32 KB -> 400
            req_nan = urllib.request.Request(
                f'{base}/api/workbench/commit',
                data=b'{"schema":"parallax.workbench.classroom.v1","session":"aula-sec-01","baseRevision":0,"lab":"network","type":"snapshot","payload":{"snapshot":{"x":NaN}}}',
                headers={'Content-Type': 'application/json', 'X-Parallax-Teacher-Token': token},
                method='POST',
            )
            with self.assertRaises(urllib.error.HTTPError) as ctx_nan:
                urllib.request.urlopen(req_nan, timeout=2.0)
            self.assertEqual(ctx_nan.exception.code, 400)
            ctx_nan.exception.close()

            c_ctrl, _ = self._post_json(f'{base}/api/workbench/commit', {
                'schema': WORKBENCH_CLASSROOM_SCHEMA,
                'session': 'aula-sec-01',
                'baseRevision': 0,
                'lab': 'network',
                'type': 'snapshot',
                'payload': {'snapshot': {'ok': True}, 'instruction': 'Hola\x1b[31mANSI'},
            }, auth)
            self.assertEqual(c_ctrl, 400)

            deep: dict = {'leaf': 1}
            for _ in range(14):
                deep = {'nested': deep}
            c_deep, _ = self._post_json(f'{base}/api/workbench/commit', {
                'schema': WORKBENCH_CLASSROOM_SCHEMA,
                'session': 'aula-sec-01',
                'baseRevision': 0,
                'lab': 'network',
                'type': 'snapshot',
                'payload': {'snapshot': deep},
            }, auth)
            self.assertEqual(c_deep, 400)

            c_big, _ = self._post_json(f'{base}/api/workbench/commit', {
                'schema': WORKBENCH_CLASSROOM_SCHEMA,
                'session': 'aula-sec-01',
                'baseRevision': 0,
                'lab': 'network',
                'type': 'snapshot',
                'payload': {'snapshot': {'blob': 'A' * 40000}},
            }, auth)
            self.assertEqual(c_big, 400)

            # Sesión malformada en snapshot y events -> 400
            for bad_ep in ('/api/workbench/snapshot?session=../bad!', '/api/events?session=bad!sess'):
                with self.assertRaises(urllib.error.HTTPError) as ctx_bad:
                    urllib.request.urlopen(f'{base}{bad_ep}', timeout=2.0)
                self.assertEqual(ctx_bad.exception.code, 400)
                ctx_bad.exception.close()

            # 3. Top-level __replace__ limpia claves antiguas sin filtrar la marca __replace__
            c_r1, _ = self._post_json(f'{base}/api/workbench/commit', {
                'schema': WORKBENCH_CLASSROOM_SCHEMA,
                'session': 'aula-sec-01',
                'baseRevision': 0,
                'lab': 'network',
                'type': 'snapshot',
                'payload': {'snapshot': {'oldKey': 1, 'keep': 2}, 'status': 'OK'},
            }, auth)
            self.assertEqual(c_r1, 200)
            c_r2, _ = self._post_json(f'{base}/api/workbench/commit', {
                'schema': WORKBENCH_CLASSROOM_SCHEMA,
                'session': 'aula-sec-01',
                'baseRevision': 1,
                'lab': 'network',
                'type': 'delta',
                'payload': {'delta': {'__replace__': True, 'keep': 3}, 'status': 'OK'},
            }, auth)
            self.assertEqual(c_r2, 200)
            with urllib.request.urlopen(f'{base}/api/workbench/snapshot?session=aula-sec-01', timeout=2.0) as resp:
                self.assertEqual(resp.headers.get('X-Frame-Options'), 'DENY')
                self.assertEqual(resp.headers.get('Cross-Origin-Resource-Policy'), 'same-origin')
                snap2 = json.loads(resp.read().decode('utf-8'))
                self.assertEqual(snap2['payload']['snapshot'], {'keep': 3})
                self.assertNotIn('__replace__', snap2['payload']['snapshot'])

            # 4. Carrera de recarga con el mismo client_id: el cierre del hilo viejo NO borra al nuevo suscriptor
            ev_old: list[dict] = []
            ev_new: list[dict] = []
            t_old, _ = self._start_sse_reader(f'{base}/api/events?role=student&id=reload-1&session=aula-sec-01', stop_ev, ev_old)
            time.sleep(0.06)
            t_new, _ = self._start_sse_reader(f'{base}/api/events?role=student&id=reload-1&session=aula-sec-01&since=2', stop_ev, ev_new)
            threads.extend([t_old, t_new])
            t_old.join(timeout=1.5)
            self.assertFalse(t_old.is_alive(), 'El hilo SSE reemplazado debía terminar inmediatamente')

            # Confirmar que el nuevo suscriptor recibe rev 3
            c_r3, _ = self._post_json(f'{base}/api/workbench/commit', {
                'schema': WORKBENCH_CLASSROOM_SCHEMA,
                'session': 'aula-sec-01',
                'baseRevision': 2,
                'lab': 'network',
                'type': 'delta',
                'payload': {'focusId': 'sw1:eth2', 'status': 'FOCUS_SHARED'},
            }, auth)
            self.assertEqual(c_r3, 200)
            deadline = time.time() + 1.5
            while time.time() < deadline:
                if any(e.get('type') == 'workbench' and e['payload']['revision'] == 3 for e in ev_new):
                    break
                time.sleep(0.02)
            self.assertTrue(any(e.get('type') == 'workbench' and e['payload']['revision'] == 3 for e in ev_new))

            # 5. Prioridad de Last-Event-ID sobre ?since= atrasado -> devuelve workbench_ack sin duplicados
            ev_ack: list[dict] = []
            t_ack, _ = self._start_sse_reader(
                f'{base}/api/events?role=student&id=ack-stu&session=aula-sec-01&since=1',
                stop_ev,
                ev_ack,
                headers={'Last-Event-ID': '3'},
            )
            threads.append(t_ack)
            deadline = time.time() + 1.5
            while time.time() < deadline:
                if any(e.get('type') == 'workbench_ack' for e in ev_ack):
                    break
                time.sleep(0.02)
            acks = [e['payload'] for e in ev_ack if e.get('type') == 'workbench_ack']
            replayed_wb = [e for e in ev_ack if e.get('type') == 'workbench']
            self.assertEqual(len(acks), 1)
            self.assertEqual(acks[0]['revision'], 3)
            self.assertEqual(len(replayed_wb), 0)

            # 6. Tope de conexiones SSE (MAX_SSE_CLIENTS) -> cliente extra devuelve None / 503
            dummy_subs = []
            while len(srv.hub.subscribers) < MAX_SSE_CLIENTS:
                sub = srv.hub.register_sse(f'cap-{len(dummy_subs)}', 'student', 'front', session='aula-sec-01')
                self.assertIsNotNone(sub)
                dummy_subs.append(sub)
            with self.assertRaises(urllib.error.HTTPError) as ctx_503:
                urllib.request.urlopen(f'{base}/api/events?role=student&id=overflow-cli&session=aula-sec-01', timeout=2.0)
            self.assertEqual(ctx_503.exception.code, 503)
            ctx_503.exception.close()
            for ds in dummy_subs:
                srv.hub.unregister_sse(ds)
        finally:
            stop_ev.set()
            srv.stop()
            for t in threads:
                t.join(timeout=1.5)

    def test_vision_bridge_and_sse_channel(self) -> None:
        """Opción 4: puente OpenCV/ORB, manifiesto seguro, /api/vision/event (auth) y difusión SSE."""
        # 1. Puntuación ORB + RANSAC y validación de sobres parallax.vision.v1
        weak = score_orb_homography_match(5, 40)
        self.assertFalse(weak['matched'])
        strong = score_orb_homography_match(24, 30)
        self.assertTrue(strong['matched'])
        self.assertGreaterEqual(strong['confidence'], 0.7)

        ev = build_vision_event(
            kind='texture',
            event_id='tex-pcb-switch',
            label='PCB Switch 1U',
            lab='network',
            confidence=strong['confidence'],
            inliers=24,
            corners_px=[[100, 80], [260, 82], [255, 210], [95, 205]],
        )
        self.assertEqual(ev['schema'], 'parallax.vision.v1')
        with self.assertRaises(ValueError):
            build_vision_event(kind='texture', event_id='bad', label='Hola\x1b[31m', confidence=0.9)

        # 2. Manifiesto de texturas seguro (bloquea path traversal y archivos no-imagen)
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            (tdir / 'pcb_switch.png').write_bytes(b'\x89PNG\r\n\x1a\n')
            (tdir / 'notes.txt').write_text('ignorar', encoding='utf-8')
            (tdir / 'manifest.json').write_text(json.dumps({
                'templates': [
                    {'id': 'pcb-1', 'file': 'pcb_switch.png', 'label': 'PCB Switch', 'lab': 'network'},
                    {'id': 'escape', 'file': '../passwd.png', 'label': 'Malicioso'},
                    {'id': 'txt', 'file': 'notes.txt', 'label': 'No imagen'},
                ],
            }), encoding='utf-8')
            loaded = load_template_manifest(tdir)
            self.assertEqual(len(loaded), 1)
            self.assertEqual(loaded[0]['id'], 'pcb-1')
            self.assertEqual(loaded[0]['lab'], 'network')

        # 3. Loopback HTTP + SSE + controles de seguridad en /api/vision/event
        web_root = ROOT / 'CABE_2R_UNC' / 'web'
        token = 'vision-token-2026'
        srv = ParallaxMasterServer(
            web_root=web_root,
            host='127.0.0.1',
            http_port=0,
            udp_imu_port=0,
            udp_video_port=0,
            multicast_group='',
            session_id='aula-vis-01',
            teacher_token=token,
        )
        srv.start()
        stop_ev = threading.Event()
        sse_events: list[dict] = []
        threads: list[threading.Thread] = []
        try:
            base = f'http://127.0.0.1:{srv.http_port}'
            t_sse, _ = self._start_sse_reader(f'{base}/api/events?role=student&id=vis-stu&session=aula-vis-01', stop_ev, sse_events)
            threads.append(t_sse)
            time.sleep(0.06)

            # Cross-origin y DNS-rebinding sin token -> 403
            c_cors, _ = self._post_json(f'{base}/api/vision/event', ev, {'Origin': 'https://evil.example'})
            self.assertEqual(c_cors, 403)
            c_reb, _ = self._post_json(f'{base}/api/vision/event', ev, {'Host': f'evil.local:{srv.http_port}'})
            self.assertEqual(c_reb, 403)

            # Publicación autorizada desde vision_bridge local -> 200 + SSE `vision` + /api/vision/latest
            self.assertTrue(post_vision_event(base, ev, teacher_token=token))
            deadline = time.time() + 1.5
            while time.time() < deadline:
                if any(e.get('type') == 'vision' and e['payload']['id'] == 'tex-pcb-switch' for e in sse_events):
                    break
                time.sleep(0.02)
            self.assertTrue(any(e.get('type') == 'vision' and e['payload']['id'] == 'tex-pcb-switch' for e in sse_events))

            with urllib.request.urlopen(f'{base}/api/vision/latest', timeout=2.0) as resp:
                latest = json.loads(resp.read().decode('utf-8'))
                self.assertEqual(latest['totalEvents'], 1)
                self.assertEqual(latest['latest']['label'], 'PCB Switch 1U')
        finally:
            stop_ev.set()
            srv.stop()
            for t in threads:
                t.join(timeout=1.5)


def main() -> None:
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(TestParallaxMasterStation)
    result = unittest.TextTestRunner(verbosity=0).run(suite)
    if not result.wasSuccessful():
        raise SystemExit(1)
    print(f'[PASS] station/ Estación Maestra Python validada ({result.testsRun} casos unittest: PXIM, PXF1 anti-lag, A/B1/B2 y loopback HTTP+UDP)')


if __name__ == '__main__':
    main()
