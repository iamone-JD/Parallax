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


def validate_palm_landmarks(landmarks: list[tuple[float, float]], aspect: float = 4.0 / 3.0) -> bool:
    """Valida proporciones anatómicas básicas de la palma para descartar falsos positivos."""
    if len(landmarks) < 21:
        return False
    for x, y in landmarks[:21]:
        if not (math.isfinite(x) and math.isfinite(y)) or x < -0.12 or x > 1.12 or y < -0.12 or y > 1.12:
            return False
    wx, wy = landmarks[0]
    ix, iy = landmarks[5]
    mx, my = landmarks[9]
    px, py = landmarks[17]
    palm_len = math.hypot((wx - mx) * aspect, wy - my)
    palm_w = math.hypot((ix - px) * aspect, iy - py)
    palm_scale = max(palm_len, palm_w)
    if palm_len < 0.025 or palm_scale < 0.055 or palm_scale > 0.62:
        return False
    ratio = palm_w / max(palm_len, 1e-4)
    if not (0.25 <= ratio <= 1.95):
        return False
    v1x, v1y = (ix - wx) * aspect, iy - wy
    v2x, v2y = (px - wx) * aspect, py - wy
    palm_area = abs(v1x * v2y - v1y * v2x) * 0.5
    return palm_area >= (palm_scale * palm_scale * 0.08)


def detect_pinch_from_landmarks(
    landmarks: list[tuple[float, float]],
    aspect: float = 4.0 / 3.0,
) -> dict[str, float | bool]:
    """Calcula pellizco invariante a escala (pulgar #4 e índice #8) a partir de 21 landmarks."""
    if len(landmarks) < 21:
        return {'pinching': False, 'x': 0.5, 'y': 0.5, 'dist': 1.0, 'ratio': 1.0}
    tx, ty = landmarks[4]
    ix, iy = landmarks[8]
    wx, wy = landmarks[0]
    mx, my = landmarks[9]
    p5x, p5y = landmarks[5]
    p17x, p17y = landmarks[17]
    palm_scale = max(
        math.hypot((wx - mx) * aspect, wy - my),
        math.hypot((p5x - p17x) * aspect, p5y - p17y),
    )
    if palm_scale > 1e-4:
        dist = math.hypot((tx - ix) * aspect, ty - iy)
        ratio = dist / palm_scale
        pinching = ratio < 0.34
    else:
        dist = math.hypot(tx - ix, ty - iy)
        ratio = dist
        pinching = dist < 0.065
    return {
        'pinching': pinching,
        'x': round(1.0 - (tx + ix) * 0.5, 4),
        'y': round(1.0 - (ty + iy) * 0.5, 4),
        'dist': round(dist, 4),
        'ratio': round(ratio, 4),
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

    hands = mp.solutions.hands.Hands(max_num_hands=1, min_detection_confidence=0.72, min_tracking_confidence=0.68)
    cap = cv2.VideoCapture(args.camera)
    cap.set(cv2.CAP_PROP_FPS, 30)
    print(f'Puente de cámara fija activo -> {args.station} (Ctrl+C para salir)')
    try:
        while cap.isOpened():
            ok, frame = cap.read()
            if not ok:
                continue
            h, w = frame.shape[:2]
            aspect = (w / h) if h > 0 else (4.0 / 3.0)
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            res = hands.process(rgb)
            if not res.multi_hand_landmarks:
                continue
            pts = [(lm.x, lm.y) for lm in res.multi_hand_landmarks[0].landmark]
            if not validate_palm_landmarks(pts, aspect):
                continue
            gesture = detect_pinch_from_landmarks(pts, aspect)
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
