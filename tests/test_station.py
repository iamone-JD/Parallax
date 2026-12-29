"""Pruebas automatizadas de la Estación Maestra Parallax OST (protocolos UDP, Classroom y loopback).

Compatible tanto con ejecución directa (`python3 tests/test_station.py`) como con descubrimiento
estándar (`python3 -m unittest discover -s tests -p "test_station.py"`).
"""

from __future__ import annotations

import json
import socket
import sys
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from hardware.ost_glasses.pi_zero_client.client_pi import build_hybrid_url
from station.hand_bridge import detect_pinch_from_landmarks, select_active_hand, validate_palm_landmarks
from station.protocol import (
    ClassroomHub,
    ComplementaryImuFilter,
    MAX_B2_VIDEO_CLIENTS,
    MjpegUdpReassembler,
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


def main() -> None:
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(TestParallaxMasterStation)
    result = unittest.TextTestRunner(verbosity=0).run(suite)
    if not result.wasSuccessful():
        raise SystemExit(1)
    print(f'[PASS] station/ Estación Maestra Python validada ({result.testsRun} casos unittest: PXIM, PXF1 anti-lag, A/B1/B2 y loopback HTTP+UDP)')


if __name__ == '__main__':
    main()
