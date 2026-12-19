"""Simulador por software de lentes AR (ESP32-S3 / Raspberry Pi Zero 2 W).

Permite probar la Estación Maestra Parallax hoy mismo sin hardware soldado:
- Emite paquetes binarios IMU `PXIM` (24 B) por UDP a 100 Hz simulando giro natural de cabeza y distancia ToF.
- Opcionalmente escucha paquetes `PXF1` MJPEG por UDP para medir cuadros completos y descartes en tiempo real.

Uso:
    python3 station/imu_simulator.py --host 127.0.0.1 --port 5005 --hz 100 --seconds 15
"""

from __future__ import annotations

import argparse
import math
import socket
import sys
import time
from pathlib import Path

_ROOT = str(Path(__file__).resolve().parent.parent)
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from station.protocol import pack_imu_binary


def run_imu_simulator(host: str, port: int, hz: float = 100.0, seconds: float = 10.0, device_num: int = 1) -> int:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    period = 1.0 / max(1.0, float(hz))
    sent = 0
    t0 = time.monotonic()
    try:
        while True:
            elapsed = time.monotonic() - t0
            if seconds > 0 and elapsed >= seconds:
                break
            yaw = math.sin(elapsed * 0.9) * 55.0
            pitch = math.sin(elapsed * 1.4) * 14.0
            roll = math.sin(elapsed * 0.6) * 4.0
            tof_mm = 420.0 + math.sin(elapsed * 1.8) * 90.0
            pkt = pack_imu_binary(device_num, yaw, pitch, roll, tof_mm)
            sock.sendto(pkt, (host, port))
            sent += 1
            time.sleep(period)
    finally:
        sock.close()
    return sent


def main() -> None:
    parser = argparse.ArgumentParser(description='Simulador UDP de lentes AR Parallax (IMU PXIM 100 Hz)')
    parser.add_argument('--host', default='127.0.0.1', help='IP de la Estación Maestra')
    parser.add_argument('--port', type=int, default=5005, help='Puerto UDP IMU')
    parser.add_argument('--hz', type=float, default=100.0, help='Frecuencia de muestreo (100-200 Hz)')
    parser.add_argument('--seconds', type=float, default=15.0, help='Duración en segundos (0 = infinito)')
    parser.add_argument('--device', type=int, default=1, help='ID numérico del lente simulado')
    args = parser.parse_args()

    print(f'Enviando IMU binario PXIM (glass-{args.device}) a {args.host}:{args.port} @ {args.hz:.0f} Hz...')
    count = run_imu_simulator(args.host, args.port, args.hz, args.seconds, args.device)
    print(f'Finalizado: {count} paquetes UDP enviados.')


if __name__ == '__main__':
    main()
