"""Pruebas automatizadas de la Estación Maestra Parallax OST (protocolos UDP, Classroom y loopback)."""

from __future__ import annotations

import json
import socket
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from hardware.ost_glasses.pi_zero_client.client_pi import build_hybrid_url
from station.hand_bridge import detect_pinch_from_landmarks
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


def test_imu_protocol_and_filter() -> None:
    pkt = pack_imu_binary(7, 42.5, -12.25, 3.0, 380.0)
    assert len(pkt) == 24, f'Tamaño PXIM inesperado: {len(pkt)}'
    parsed = parse_imu_packet(pkt)
    assert parsed is not None and parsed['id'] == 'glass-7' and abs(parsed['yaw'] - 42.5) < 1e-3
    assert parsed['format'] == 'binary' and abs(parsed['tof_mm'] - 380.0) < 0.2

    js_parsed = parse_imu_packet(json.dumps({'id': 'pi-1', 'yaw': -90, 'pitch': 5, 'roll': 1, 'tof_mm': 510}).encode())
    assert js_parsed is not None and js_parsed['id'] == 'pi-1' and js_parsed['yaw'] == -90.0
    assert parse_imu_packet(b'bad-packet') is None
    assert parse_imu_packet(pack_imu_binary(1, float('nan'), 0, 0, 400)) is None

    filt = ComplementaryImuFilter(alpha=0.95)
    pose = filt.update(0.0, 0.0, 1.0, 0.0, 0.0, 90.0, 0.1)
    assert abs(pose['yaw'] - 9.0) < 0.1


def test_mjpeg_udp_zero_lag_reassembly() -> None:
    jpeg_1 = b'\xff\xd8' + (b'A' * 3600) + b'\xff\xd9'
    jpeg_2 = b'\xff\xd8' + (b'B' * 4100) + b'\xff\xd9'
    chunks_1 = pack_mjpeg_udp_chunks(1, jpeg_1, zone_id=1)
    chunks_2 = pack_mjpeg_udp_chunks(2, jpeg_2, zone_id=1)
    assert len(chunks_1) == 4 and len(chunks_2) == 4

    reasm = MjpegUdpReassembler()
    # Simular pérdida parcial del cuadro #1: solo llega el primer fragmento antes de que llegue el cuadro #2
    assert reasm.feed(chunks_1[0]) is None
    res = None
    for ch in chunks_2:
        res = reasm.feed(ch)
    assert res is not None, 'El cuadro #2 debería haberse completado'
    fid, zid, data = res
    assert fid == 2 and zid == 1 and data == jpeg_2
    assert reasm.dropped_frames == 1 and reasm.completed_frames == 1
    # Paquete tardío del cuadro #1 debe ignorarse silenciosamente
    assert reasm.feed(chunks_1[1]) is None


def test_classroom_hub_policies() -> None:
    hub = ClassroomHub()
    sub_s = hub.register_sse('stu-1', 'student', 'left')
    # Consumir mensaje inicial
    first = sub_s.out_queue.get_nowait()
    assert first['type'] == 'state'

    # En Modo A, IMU no debe inyectarse al estudiante
    hub.ingest_imu({'id': 'glass-1', 'yaw': 30, 'pitch': 0, 'roll': 0, 'tof_mm': 400})
    assert sub_s.out_queue.empty(), 'En Modo A el IMU no debe retransmitirse a alumnos'

    # Cambiar a Modo B2 y validar entrega IMU + tope de 4 clientes UDP de video puro
    hub.update_state({'mode': 'B2', 'lab': 'network'})
    st_msg = sub_s.out_queue.get_nowait()
    assert st_msg['payload']['mode'] == 'B2'

    hub.ingest_imu({'id': 'glass-1', 'yaw': 45, 'pitch': -5, 'roll': 0, 'tof_mm': 390})
    imu_msg = sub_s.out_queue.get_nowait()
    assert imu_msg['type'] == 'imu' and imu_msg['payload']['yaw'] == 45

    for i in range(MAX_B2_VIDEO_CLIENTS):
        assert hub.register_udp_target('127.0.0.1', 6100 + i) is True
    assert hub.register_udp_target('127.0.0.1', 6999) is False, 'B2 debe acotar video puro a 4 destinos'


def test_hand_bridge_and_pi_helpers() -> None:
    lm = [(0.5, 0.5)] * 21
    lm[4] = (0.40, 0.40)
    lm[8] = (0.42, 0.41)
    g = detect_pinch_from_landmarks(lm)
    assert g['pinching'] is True
    url = build_hybrid_url('192.168.1.10', 8080, 'network', 'left', 'ips_240x240')
    assert 'role=student' in url and 'zone=left' in url and 'mirror=1' in url


def test_master_server_loopback_end_to_end() -> None:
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
        # 1. GET /api/status
        with urllib.request.urlopen(f'{base}/api/status', timeout=2.0) as resp:
            status = json.loads(resp.read().decode('utf-8'))
            assert status['schema'] == 'parallax.station.v1' and status['mode'] == 'A'

        # 2. Defensa contra path traversal en archivos estáticos
        traversal_blocked = False
        try:
            urllib.request.urlopen(f'{base}/../registro.csv', timeout=2.0)
        except urllib.error.HTTPError as e:
            traversal_blocked = e.code == 404
        assert traversal_blocked, 'Path traversal debe devolver 404'

        # 3. POST /api/state (cambiar a Modo B2)
        req_state = urllib.request.Request(
            f'{base}/api/state',
            data=json.dumps({'mode': 'B2', 'lab': 'network'}).encode('utf-8'),
            headers={'Content-Type': 'application/json'},
            method='POST',
        )
        with urllib.request.urlopen(req_state, timeout=2.0) as resp:
            assert json.loads(resp.read().decode('utf-8'))['mode'] == 'B2'

        # 4. Ingestión real de paquete binario UDP IMU
        tx_imu = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        tx_imu.sendto(pack_imu_binary(9, 25.0, -4.0, 0.5, 410.0), ('127.0.0.1', srv.udp_imu_port))
        tx_imu.close()
        time.sleep(0.08)
        with urllib.request.urlopen(f'{base}/api/status', timeout=2.0) as resp:
            st2 = json.loads(resp.read().decode('utf-8'))
            assert st2['imu_devices'] == 1, f'Se esperaba 1 dispositivo IMU: {st2}'

        # 5. POST /api/frame -> recepción real de fragmentos UDP PXF1 y reensamblado exacto
        fake_jpeg = b'\xff\xd8' + bytes(range(256)) * 18 + b'\xff\xd9'
        req_frame = urllib.request.Request(
            f'{base}/api/frame?zone=2',
            data=fake_jpeg,
            headers={'Content-Type': 'image/jpeg'},
            method='POST',
        )
        with urllib.request.urlopen(req_frame, timeout=2.0) as resp:
            fr_res = json.loads(resp.read().decode('utf-8'))
            assert fr_res['ok'] is True and fr_res['udp_packets'] >= 4

        reasm = MjpegUdpReassembler()
        assembled = None
        for _ in range(fr_res['udp_packets']):
            dgram, _ = rx_sock.recvfrom(2048)
            assembled = reasm.feed(dgram)
        assert assembled is not None and assembled[1] == 2 and assembled[2] == fake_jpeg
    finally:
        rx_sock.close()
        srv.stop()


def main() -> None:
    test_imu_protocol_and_filter()
    test_mjpeg_udp_zero_lag_reassembly()
    test_classroom_hub_policies()
    test_hand_bridge_and_pi_helpers()
    test_master_server_loopback_end_to_end()
    print('[PASS] station/ Estación Maestra Python validada (PXIM, PXF1 anti-lag, Modos A/B1/B2 y loopback HTTP+UDP)')


if __name__ == '__main__':
    main()
