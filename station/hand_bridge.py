"""Puente opcional de visión por computadora para cámara USB fija en la Estación Maestra.

Implementa la arquitectura de la Sección 4/5:
- Captura en estación fija (webcam USB de escritorio del docente) usando OpenCV + MediaPipe Hands (21 puntos).
- Corre en proceso/hilo independiente a ~30 FPS sin bloquear el renderizado ni el servidor UDP/IMU.
- Envía gestos (pellizco y coordenadas normalizadas) por POST local a la Estación Maestra.

Si OpenCV/MediaPipe no están instalados, el resto de la Estación Maestra funciona 100% con
MediaPipe WASM en el navegador y Python stdlib.

Uso:
    python3 station/hand_bridge.py --dry-run
    python3 station/hand_bridge.py --station http://127.0.0.1:8080 --camera 0
"""

from __future__ import annotations

import argparse
import json
import math
import urllib.request


def detect_pinch_from_landmarks(landmarks: list[tuple[float, float]]) -> dict[str, float | bool]:
    """Calcula distancia de pellizco (pulgar #4 e índice #8) a partir de 21 landmarks normalizados."""
    if len(landmarks) < 21:
        return {'pinching': False, 'x': 0.5, 'y': 0.5, 'dist': 1.0}
    tx, ty = landmarks[4]
    ix, iy = landmarks[8]
    dist = math.hypot(tx - ix, ty - iy)
    return {
        'pinching': dist < 0.065,
        'x': round(1.0 - (tx + ix) * 0.5, 4),
        'y': round(1.0 - (ty + iy) * 0.5, 4),
        'dist': round(dist, 4),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description='Puente opcional OpenCV + MediaPipe para cámara fija de Estación Maestra')
    parser.add_argument('--station', default='http://127.0.0.1:8080', help='URL local de la Estación Maestra')
    parser.add_argument('--camera', type=int, default=0, help='Índice de webcam USB')
    parser.add_argument('--dry-run', action='store_true', help='Verifica disponibilidad de dependencias sin abrir cámara')
    args = parser.parse_args()

    try:
        import cv2  # type: ignore
        import mediapipe as mp  # type: ignore
    except ImportError as exc:
        print(f'[INFO] Dependencia opcional no instalada ({exc.name}).')
        print('       Para usar cámara fija en Python: pip install opencv-python mediapipe')
        print('       Alternativa sin instalar nada: usa el botón "Control por cámara (Manos)" en holo.html (MediaPipe WASM).')
        if args.dry_run:
            return
        raise SystemExit(1)

    if args.dry_run:
        print(f'[OK] OpenCV {cv2.__version__} + MediaPipe {mp.__version__} listos para cámara fija.')
        return

    hands = mp.solutions.hands.Hands(max_num_hands=1, min_detection_confidence=0.6, min_tracking_confidence=0.6)
    cap = cv2.VideoCapture(args.camera)
    cap.set(cv2.CAP_PROP_FPS, 30)
    print(f'Puente de cámara fija activo -> {args.station} (Ctrl+C para salir)')
    try:
        while cap.isOpened():
            ok, frame = cap.read()
            if not ok:
                continue
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            res = hands.process(rgb)
            if not res.multi_hand_landmarks:
                continue
            pts = [(lm.x, lm.y) for lm in res.multi_hand_landmarks[0].landmark]
            gesture = detect_pinch_from_landmarks(pts)
            body = json.dumps({'hand_gesture': gesture}).encode('utf-8')
            req = urllib.request.Request(
                f'{args.station.rstrip("/")}/api/state',
                data=body,
                headers={'Content-Type': 'application/json'},
                method='POST',
            )
            try:
                urllib.request.urlopen(req, timeout=0.2)
            except OSError:
                pass
    except KeyboardInterrupt:
        pass
    finally:
        cap.release()
        hands.close()


if __name__ == '__main__':
    main()
