"""Genera los modelos 3D glTF binario (.glb) para Parallax (Laboratorio 2R).

Modelos generados en web/:
  - A.glb  : Postura A (0°, 90°) — codo abajo/derecha, alcanza (20, 20) cm
  - B.glb  : Postura B (90°, -90°) — codo arriba/izquierda, alcanza (20, 20) cm
  - C.glb  : Postura C (0°, 0°) — brazo extendido (singular), punta en (40, 0) cm
  - AB.glb : Comparación simultánea (A sólida + B translúcida)

Uso:
    python3 generar.py   (macOS / Linux)
    py generar.py        (Windows)

Sin dependencias externas (solo biblioteca estándar de Python 3).
"""

import itertools
import json
import math
import struct
from pathlib import Path


def pack_u32(value: int) -> bytes:
    return struct.pack('<I', value)


# Materiales PBR: (r, g, b, alpha, alphaMode)
MATERIALS = [
    (0.025, 0.055, 0.112, 1.0, None),     # 0: Tablero oscuro
    (0.070, 0.145, 0.235, 1.0, None),     # 1: Articulaciones / base superior
    (0.060, 0.780, 0.640, 1.0, None),     # 2: Eslabón 1 (verde agua)
    (1.000, 0.380, 0.065, 1.0, None),     # 3: Eslabón 2 y punta (naranja)
    (0.870, 0.950, 1.000, 1.0, None),     # 4: Ejes principales X/Y y tapas claras
    (1.000, 0.800, 0.100, 1.0, None),     # 5: Objetivo en (20, 20) cm (amarillo)
    (0.190, 0.280, 0.360, 1.0, None),     # 6: Cuadrícula secundaria y base inferior
    (0.060, 0.780, 0.640, 0.38, 'BLEND'), # 7: Eslabón 1 fantasma (comparación B)
    (1.000, 0.380, 0.065, 0.38, 'BLEND'), # 8: Eslabón 2 fantasma (comparación B)
    (0.450, 0.600, 0.750, 0.35, 'BLEND'), # 9: Articulaciones fantasma (comparación B)
]

# (etiqueta, lista de (angle_a, angle_b, ghost), punto esperado del primer brazo)
MODELS = [
    ('A', [(0, 90, False)], (20.0, 20.0)),
    ('B', [(90, -90, False)], (20.0, 20.0)),
    ('C', [(0, 0, False)], (40.0, 0.0)),
    ('AB', [(0, 90, False), (90, -90, True)], (20.0, 20.0)),
]

LINK_LENGTH_CM = 20.0
DISC_SEGMENTS = 40


def build_model_glb(label: str, arms, expected_xy, out_dir: Path) -> Path:
    groups = [[] for _ in MATERIALS]

    def add_tri(mat: int, p, q, r):
        u = [y - x for x, y in zip(p, q)]
        v = [y - x for x, y in zip(p, r)]
        n = [u[i - 2] * v[i - 1] - u[i - 1] * v[i - 2] for i in range(3)]
        norm = math.hypot(*n)
        n = [c / norm for c in n]
        for pt in (p, q, r):
            groups[mat].append(([coord / 100.0 for coord in pt], n))

    def box(mat: int, x: float, y: float, z: float, w: float, d: float, h: float, yaw_deg: float = 0.0):
        rad = math.radians(yaw_deg)
        ca, sa = math.cos(rad), math.sin(rad)
        for axis, sign in itertools.product(range(3), (-1, 1)):
            corners = []
            for u, v in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                t = [0, 0, 0]
                t[axis] = sign
                t[(axis + 1) % 3] = u * sign
                t[(axis + 2) % 3] = v
                lx = t[0] * w / 2.0
                lz = t[1] * h / 2.0
                ly = -t[2] * d / 2.0
                rx = lx * ca - ly * sa
                ry = lx * sa + ly * ca
                corners.append((x + rx, z + lz, -(y + ry)))
            add_tri(mat, corners[0], corners[1], corners[2])
            add_tri(mat, corners[0], corners[2], corners[3])

    def disc(mat: int, x: float, y: float, z: float, r: float, h: float):
        step = 2.0 * math.pi / DISC_SEGMENTS
        for i in range(DISC_SEGMENTS):
            def pt(idx: int, dz: float):
                ang = idx * step
                return (x + r * math.cos(ang), z + dz, -y - r * math.sin(ang))

            j = i + 1
            add_tri(mat, pt(i, 0), pt(j, 0), pt(j, h))
            add_tri(mat, pt(i, 0), pt(j, h), pt(i, h))
            add_tri(mat, (x, z + h, -y), pt(i, h), pt(j, h))
            add_tri(mat, (x, z, -y), pt(j, 0), pt(i, 0))

    # Tablero de 52 x 32 x 1.2 cm (tope en Z = 1.20 cm)
    box(0, 20, 10, 0.6, 52, 32, 1.2)

    # Cuadrícula cada 5 cm con ligero desfase en Z para evitar Z-fighting
    for k in range(0, 41, 5):
        box(6 if k else 4, k, 10, 1.215, 0.09, 28, 0.02)
    for k in range(0, 21, 5):
        box(6 if k else 4, 20, k, 1.225, 48, 0.09, 0.02)

    # Objetivo amarillo en (20, 20) cm
    disc(5, 20, 20, 1.25, 3.0, 0.15)
    disc(0, 20, 20, 1.40, 2.0, 0.05)
    disc(5, 20, 20, 1.45, 0.7, 0.05)

    # Base del brazo en el origen (0, 0) cm
    disc(6, 0, 0, 1.25, 4.0, 2.0)
    disc(1, 0, 0, 3.25, 3.3, 2.0)

    # Eslabones y articulaciones (soporta ángulos arbitrarios y modo fantasma)
    first_tip = None
    for angle_a, angle_b, ghost in arms:
        x = 0.0
        y = 0.0
        joint_mat = 9 if ghost else 1
        cap_mat = 9 if ghost else 4
        for idx, theta in enumerate((angle_a, angle_a + angle_b)):
            link_mat = (7 + idx) if ghost else (2 + idx)
            rad = math.radians(theta)
            dx = LINK_LENGTH_CM * math.cos(rad)
            dy = LINK_LENGTH_CM * math.sin(rad)
            h = 6.0 + 4.0 * idx
            box(link_mat, x + dx / 2.0, y + dy / 2.0, h, LINK_LENGTH_CM, 3.0, 2.5, yaw_deg=theta)
            if not ghost or idx == 1:
                disc(joint_mat, x, y, h - 1.3, 2.4, 3.5)
                disc(cap_mat, x, y, h + 2.2, 1.5, 0.4)
                disc(link_mat, x, y, h + 2.6, 0.75, 0.15)
            x += dx
            y += dy

        if not ghost:
            disc(1, x, y, 8.5, 1.7, 3.0)
            disc(4, x, y, 11.5, 1.0, 0.4)
            disc(3, x, y, 2.0, 0.45, 6.5)

        if first_tip is None:
            first_tip = (round(x, 4), round(y, 4))

    assert first_tip == expected_xy, f'Posición inesperada para {label}: {first_tip} != {expected_xy}'

    # Empaquetado glTF 2.0 binario (GLB) omitiendo materiales sin geometría
    primitives = []
    data = bytearray()
    buffer_views = []
    accessors = []
    used_materials = []

    for mat_idx, rows in enumerate(groups):
        if not rows:
            continue
        out_mat_idx = len(used_materials)
        r, g, b, alpha, alpha_mode = MATERIALS[mat_idx]
        mat_def = {
            'pbrMetallicRoughness': {
                'baseColorFactor': [r, g, b, alpha],
                'metallicFactor': 0.13,
                'roughnessFactor': 0.55,
            }
        }
        if alpha_mode:
            mat_def['alphaMode'] = alpha_mode
            mat_def['doubleSided'] = True
        used_materials.append(mat_def)

        pos_acc_idx = len(accessors)
        for arr in zip(*rows):
            buffer_views.append({
                'buffer': 0,
                'byteOffset': len(data),
                'byteLength': 12 * len(arr),
            })
            for vec in arr:
                data.extend(struct.pack('<3f', *vec))
            accessors.append({
                'bufferView': len(buffer_views) - 1,
                'componentType': 5126,
                'count': len(arr),
                'type': 'VEC3',
                'min': [min(col) for col in zip(*arr)],
                'max': [max(col) for col in zip(*arr)],
            })
        primitives.append({
            'attributes': {'POSITION': pos_acc_idx, 'NORMAL': pos_acc_idx + 1},
            'material': out_mat_idx,
        })

    gltf = {
        'asset': {'version': '2.0', 'generator': 'Parallax-2R generar.py'},
        'scene': 0,
        'scenes': [{'nodes': [0]}],
        'nodes': [{'mesh': 0}],
        'meshes': [{'primitives': primitives}],
        'materials': used_materials,
        'buffers': [{'byteLength': len(data)}],
        'bufferViews': buffer_views,
        'accessors': accessors,
    }

    json_bytes = json.dumps(gltf, separators=(',', ':')).encode('utf-8')
    json_bytes += b' ' * (-len(json_bytes) % 4)
    bin_bytes = bytes(data) + b'\x00' * (-len(data) % 4)

    total_length = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)
    glb = (
        b'glTF'
        + pack_u32(2)
        + pack_u32(total_length)
        + pack_u32(len(json_bytes))
        + b'JSON'
        + json_bytes
        + pack_u32(len(bin_bytes))
        + b'BIN\x00'
        + bin_bytes
    )

    out_path = out_dir / f'{label}.glb'
    out_path.write_bytes(glb)
    return out_path


def main() -> None:
    web_dir = Path(__file__).resolve().parent / 'web'
    web_dir.mkdir(parents=True, exist_ok=True)
    for label, arms, expected_xy in MODELS:
        out_path = build_model_glb(label, arms, expected_xy, web_dir)
        print(f'Generado {out_path.name} ({out_path.stat().st_size:,} bytes)')


if __name__ == '__main__':
    main()
