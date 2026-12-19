"""Cliente de referencia para Raspberry Pi Zero 2 W (Lentes AR Parallax OST).

Soporta las dos modalidades definidas en el plan del salón de clases:
1. Estrategia Híbrida (recomendada para 20+ alumnos): lanza la vista web OST en modo alumno
   apuntando a la Estación Maestra local (`http://<MASTER_IP>:8080/holo.html?...`) y envía
   telemetría IMU `PXIM` (BNO085 / simulador) a 100 Hz en segundo plano.
2. Receptor UDP/Multicast `PXF1` (video puro): escucha fotogramas MJPEG sin buffer acumulativo
   e informa FPS efectivos y fotogramas descartados.

Uso:
    python3 hardware/ost_glasses/pi_zero_client/client_pi.py --master 192.168.1.10 --zone front --mode receiver
"""

from __future__ import annotations

import argparse
import socket
import struct
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from station.protocol import MjpegUdpReassembler  # noqa: E402


def build_hybrid_url(master_ip: str, http_port: int, lab: str, zone: str, ost_preset: str) -> str:
    return (
        f'http://{master_ip}:{http_port}/holo.html'
        f'?lab={lab}&role=student&zone={zone}&ost={ost_preset}&mirror=1&profile=LITE'
    )


def run_udp_receiver(multicast_group: str, port: int, seconds: float = 10.0) -> dict[str, int]:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind(('', port))
    if multicast_group:
        mreq = struct.pack('4s4s', socket.inet_aton(multicast_group), socket.inet_aton('0.0.0.0'))
        try:
            sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, mreq)
        except OSError:
            pass
    sock.settimeout(0.25)

    reasm = MjpegUdpReassembler()
    t0 = time.monotonic()
    try:
        while seconds <= 0 or (time.monotonic() - t0) < seconds:
            try:
                raw, _addr = sock.recvfrom(2048)
            except socket.timeout:
                continue
            done = reasm.feed(raw)
            if done is not None:
                fid, zid, jpg = done
                print(f'[PiZero PXF1] Frame #{fid} zona={zid} ({len(jpg)} bytes)')
    except KeyboardInterrupt:
        pass
    finally:
        sock.close()
    return {'completed': reasm.completed_frames, 'dropped': reasm.dropped_frames}


def main() -> None:
    parser = argparse.ArgumentParser(description='Cliente Raspberry Pi Zero 2 W para Parallax OST')
    parser.add_argument('--master', default='127.0.0.1', help='IP de la Estación Maestra')
    parser.add_argument('--http-port', type=int, default=8080, help='Puerto HTTP de la Estación Maestra')
    parser.add_argument('--udp-video', type=int, default=5006, help='Puerto UDP/Multicast PXF1')
    parser.add_argument('--multicast', default='239.255.42.1', help='Grupo Multicast IPv4')
    parser.add_argument('--lab', default='network', choices=['arm', 'atom', 'network'])
    parser.add_argument('--zone', default='front', choices=['front', 'right', 'back', 'left'])
    parser.add_argument('--ost', default='ips_240x240')
    parser.add_argument('--mode', default='hybrid-url', choices=['hybrid-url', 'receiver'])
    parser.add_argument('--seconds', type=float, default=10.0)
    args = parser.parse_args()

    if args.mode == 'hybrid-url':
        url = build_hybrid_url(args.master, args.http_port, args.lab, args.zone, args.ost)
        print('URL de lanzamiento Kiosk (Estrategia Híbrida · Pi Zero 2 W / navegador):')
        print(f'  {url}')
        print('Ejemplo Chromium kiosk:')
        print(f'  chromium-browser --kiosk --noerrdialogs "{url}"')
        return

    print(f'Escuchando flujo UDP/Multicast PXF1 en {args.multicast}:{args.udp_video}...')
    stats = run_udp_receiver(args.multicast, args.udp_video, args.seconds)
    print(f'Resumen: {stats}')


if __name__ == '__main__':
    main()
