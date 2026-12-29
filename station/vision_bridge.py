"""Puente avanzado de visión (Opción 4) en la Estación Maestra Python (PC RTX 3050).

Ejecuta reconocimiento de texturas complejas (OpenCV ORB + Lowe Ratio + RANSAC Homography)
y marcadores fiduciales (ArUco 4×4) en la PC del aula, enviando únicamente eventos JSON
compactos (`parallax.vision.v1`, ~250 B) a la Estación Maestra (`/api/vision/event` -> SSE).
De esta forma los dispositivos móviles (iPhone 8 Plus / lentes OST) reciben detecciones en
tiempo real con 0% de carga de CPU local y sin conexión a Internet.

El núcleo de validación, carga segura de manifiestos de texturas y puntuación de coincidencias
funciona con Python 3 stdlib (0 dependencias). `opencv-python` es estrictamente opcional.

Uso:
    python3 station/vision_bridge.py --dry-run
    python3 station/vision_bridge.py --station http://127.0.0.1:8080 --mode auto --templates ./templates
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

_ROOT = str(Path(__file__).resolve().parent.parent)
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from station.protocol import VALID_WORKBENCH_LABS, VISION_EVENT_SCHEMA, validate_vision_event

_SAFE_NAME_RE = re.compile(r'[^A-Za-z0-9._-]+')
_IMAGE_SUFFIXES = frozenset({'.png', '.jpg', '.jpeg', '.bmp', '.webp'})

ARUCO_DEFAULT_LAB_MAP = {
    0: ('arm', 'Brazo 2R · Origen (0,0)'),
    1: ('atom', 'Laboratorio Atómico'),
    2: ('network', 'Red PBR · Switch 1U'),
    3: ('network', 'Estación PC-LAB-01'),
    4: ('network', 'Estación PC-LAB-02'),
}


def score_orb_homography_match(
    inliers: int,
    total_matches: int,
    min_inliers: int = 10,
    min_ratio: float = 0.25,
) -> dict[str, Any]:
    """Evalúa la calidad geométrica de una coincidencia ORB + RANSAC devolviendo confianza [0..1]."""
    if inliers < min_inliers or total_matches <= 0:
        return {'matched': False, 'confidence': 0.0, 'inlier_ratio': 0.0}
    ratio = min(1.0, max(0.0, inliers / float(total_matches)))
    if ratio < min_ratio and inliers < min_inliers + 6:
        return {'matched': False, 'confidence': 0.0, 'inlier_ratio': round(ratio, 3)}
    conf = min(0.99, max(0.5, (inliers / 32.0) * 0.65 + ratio * 0.35))
    return {
        'matched': True,
        'confidence': round(conf, 3),
        'inlier_ratio': round(ratio, 3),
    }


def build_vision_event(
    *,
    kind: str,
    event_id: str,
    label: str,
    confidence: float,
    source: str = 'station-opencv',
    lab: str | None = None,
    inliers: int | None = None,
    corners_px: list[list[float]] | None = None,
    pose: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Construye y valida un sobre `parallax.vision.v1` listo para publicar por HTTP/SSE."""
    clean_id = _SAFE_NAME_RE.sub('-', str(event_id).strip())[:64].strip('-') or 'det-0'
    ev: dict[str, Any] = {
        'schema': VISION_EVENT_SCHEMA,
        'source': source,
        'kind': kind,
        'id': clean_id,
        'label': str(label).strip()[:96],
        'confidence': round(max(0.0, min(1.0, float(confidence))), 3),
    }
    if lab in VALID_WORKBENCH_LABS:
        ev['lab'] = lab
    if inliers is not None:
        ev['inliers'] = int(max(0, inliers))
    if corners_px is not None:
        ev['cornersPx'] = [[round(float(x), 1), round(float(y), 1)] for x, y in corners_px[:4]]
    if pose is not None:
        ev['pose'] = pose
    ok, reason = validate_vision_event(ev)
    if not ok:
        raise ValueError(f'Evento parallax.vision.v1 inválido: {reason}')
    return ev


def load_template_manifest(templates_dir: Path) -> list[dict[str, Any]]:
    """Carga un catálogo seguro de imágenes de textura desde una carpeta local (sin symlinks ni traversal)."""
    root = templates_dir.resolve()
    if not root.is_dir():
        return []

    entries: list[dict[str, Any]] = []
    manifest_path = root / 'manifest.json'
    if manifest_path.is_file() and not manifest_path.is_symlink():
        raw = json.loads(manifest_path.read_text(encoding='utf-8'))
        items = raw.get('templates', []) if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
        for idx, item in enumerate(items[:32]):
            if not isinstance(item, dict) or not isinstance(item.get('file'), str):
                continue
            target = (root / item['file']).resolve()
            if target.is_symlink() or not target.is_relative_to(root) or not target.is_file():
                continue
            if target.suffix.lower() not in _IMAGE_SUFFIXES:
                continue
            lab = item.get('lab') if item.get('lab') in VALID_WORKBENCH_LABS else None
            entries.append({
                'id': _SAFE_NAME_RE.sub('-', str(item.get('id') or f'tex-{idx}'))[:48],
                'label': str(item.get('label') or target.stem)[:80],
                'lab': lab,
                'path': target,
            })
        return entries

    # Modo automático: escanear imágenes directamente dentro de templates_dir
    for p in sorted(root.iterdir()):
        if p.is_symlink() or not p.is_file() or p.suffix.lower() not in _IMAGE_SUFFIXES:
            continue
        resolved = p.resolve()
        if not resolved.is_relative_to(root):
            continue
        stem = p.stem.lower()
        lab = 'network' if ('switch' in stem or 'red' in stem or 'pcb' in stem) else (
            'atom' if ('atom' in stem or 'orbital' in stem) else (
                'arm' if ('arm' in stem or 'brazo' in stem or 'robot' in stem) else None
            )
        )
        entries.append({
            'id': _SAFE_NAME_RE.sub('-', f'tex-{p.stem}')[:48],
            'label': p.stem.replace('_', ' ').replace('-', ' ').strip()[:80],
            'lab': lab,
            'path': resolved,
        })
        if len(entries) >= 32:
            break
    return entries


def post_vision_event(station_url: str, event: dict[str, Any], teacher_token: str | None = None, timeout: float = 0.4) -> bool:
    """Envía un evento `parallax.vision.v1` a la Estación Maestra por HTTP POST JSON."""
    body = json.dumps(event, ensure_ascii=False).encode('utf-8')
    headers = {'Content-Type': 'application/json'}
    if teacher_token:
        headers['X-Parallax-Teacher-Token'] = teacher_token
    req = urllib.request.Request(
        f'{station_url.rstrip("/")}/api/vision/event',
        data=body,
        headers=headers,
        method='POST',
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status == 200
    except OSError:
        return False


def main() -> None:
    parser = argparse.ArgumentParser(description='Puente de visión avanzada Parallax XR (OpenCV ORB + ArUco -> SSE)')
    parser.add_argument('--station', default='http://127.0.0.1:8080', help='URL de la Estación Maestra local')
    parser.add_argument('--token', default=None, help='Token docente LAN (opcional si corre en 127.0.0.1)')
    parser.add_argument('--camera', type=int, default=0, help='Índice de webcam USB')
    parser.add_argument('--mode', choices=('auto', 'fiducial', 'texture'), default='auto', help='Detector activo')
    parser.add_argument('--templates', type=Path, default=None, help='Carpeta con imágenes de referencia de texturas')
    parser.add_argument('--min-inliers', type=int, default=12, help='Mínimo de inliers RANSAC para validar textura')
    parser.add_argument('--dry-run', action='store_true', help='Verifica OpenCV y plantillas sin abrir cámara')
    args = parser.parse_args()

    try:
        import cv2  # type: ignore
        import numpy as np  # type: ignore
    except ImportError as exc:
        print(f'[INFO] Dependencia opcional no instalada ({exc.name}).')
        print('       Para usar el puente OpenCV en la PC Maestra: pip install opencv-python')
        print('       Alternativa sin instalar nada: usa Fiduciales (Opción 1) y Texturas ORB (Opción 2) directamente en web/mediated.html.')
        if args.dry_run:
            return
        raise SystemExit(1)

    manifest = load_template_manifest(args.templates) if args.templates else []
    if args.dry_run:
        has_aruco = hasattr(cv2, 'aruco')
        print(f'[OK] OpenCV {cv2.__version__} listo (ArUco={has_aruco}, plantillas={len(manifest)}).')
        return

    orb = cv2.ORB_create(nfeatures=600)
    bf = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=False)
    loaded_templates = []
    if args.mode in ('auto', 'texture'):
        for entry in manifest:
            img = cv2.imread(str(entry['path']), cv2.IMREAD_GRAYSCALE)
            if img is None:
                continue
            kps, desc = orb.detectAndCompute(img, None)
            if desc is None or len(kps) < 12:
                continue
            h, w = img.shape[:2]
            loaded_templates.append({**entry, 'kps': kps, 'desc': desc, 'w': w, 'h': h})
        print(f'Plantillas de textura cargadas (ORB): {len(loaded_templates)}')

    aruco_detector = None
    if args.mode in ('auto', 'fiducial') and hasattr(cv2, 'aruco'):
        aruco_dict = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)
        aruco_params = cv2.aruco.DetectorParameters()
        aruco_detector = cv2.aruco.ArucoDetector(aruco_dict, aruco_params)

    cap = cv2.VideoCapture(args.camera)
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
    cap.set(cv2.CAP_PROP_FPS, 30)
    print(f'Puente de visión avanzada activo ({args.mode}) -> {args.station} (Ctrl+C para salir)')
    last_sent_at = 0.0
    try:
        while cap.isOpened():
            ok, frame = cap.read()
            if not ok:
                continue
            now = time.time()
            if now - last_sent_at < 0.08:
                continue
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            emitted = False

            if aruco_detector is not None:
                corners_list, ids, _ = aruco_detector.detectMarkers(gray)
                if ids is not None and len(ids) > 0:
                    mid = int(ids[0][0])
                    pts = corners_list[0][0].tolist()
                    lab_id, lbl = ARUCO_DEFAULT_LAB_MAP.get(mid, (None, f'ArUco #{mid}'))
                    ev = build_vision_event(
                        kind='fiducial',
                        event_id=f'aruco-{mid}',
                        label=lbl,
                        lab=lab_id,
                        confidence=0.96,
                        corners_px=pts,
                    )
                    post_vision_event(args.station, ev, args.token)
                    last_sent_at = now
                    emitted = True

            if not emitted and loaded_templates:
                q_kps, q_desc = orb.detectAndCompute(gray, None)
                if q_desc is not None and len(q_kps) >= 12:
                    best_ev = None
                    best_inliers = 0
                    for tpl in loaded_templates:
                        knn = bf.knnMatch(tpl['desc'], q_desc, k=2)
                        good = [m for pair in knn if len(pair) == 2 for m, n in [pair] if m.distance < 0.75 * n.distance]
                        if len(good) < args.min_inliers:
                            continue
                        src_pts = np.float32([tpl['kps'][m.queryIdx].pt for m in good]).reshape(-1, 1, 2)
                        dst_pts = np.float32([q_kps[m.trainIdx].pt for m in good]).reshape(-1, 1, 2)
                        H, mask = cv2.findHomography(src_pts, dst_pts, cv2.RANSAC, 5.0)
                        if H is None or mask is None:
                            continue
                        inliers = int(mask.ravel().sum())
                        sc = score_orb_homography_match(inliers, len(good), min_inliers=args.min_inliers)
                        if sc['matched'] and inliers > best_inliers:
                            tw, th = tpl['w'], tpl['h']
                            box = np.float32([[0, 0], [tw, 0], [tw, th], [0, th]]).reshape(-1, 1, 2)
                            proj = cv2.perspectiveTransform(box, H).reshape(4, 2).tolist()
                            if all(math.isfinite(c) for p in proj for c in p):
                                best_inliers = inliers
                                best_ev = build_vision_event(
                                    kind='texture',
                                    event_id=tpl['id'],
                                    label=tpl['label'],
                                    lab=tpl['lab'],
                                    confidence=sc['confidence'],
                                    inliers=inliers,
                                    corners_px=proj,
                                )
                    if best_ev is not None:
                        post_vision_event(args.station, best_ev, args.token)
                        last_sent_at = now
    except KeyboardInterrupt:
        pass
    finally:
        cap.release()


if __name__ == '__main__':
    main()
