"""Construye y valida todos los artefactos de Parallax (Laboratorio 2R).

Ejecuta en secuencia:
  1. generar.py     -> regenera web/A.glb, web/B.glb, web/C.glb, web/AB.glb
  2. Validación     -> comprueba glTF 2.0, alineación, normales, NaN/Inf y dimensiones
  3. empaquetar.py  -> regenera Respaldo_3D.html y valida que no queden referencias sueltas
  4. Empaquetado    -> reconstruye ../CABE_2R_UNC.zip y verifica su integridad

Uso:
    python3 construir.py   (macOS / Linux)
    py construir.py        (Windows)
"""

import json
import math
import struct
import zipfile
from pathlib import Path

import empaquetar
import generar

EXCLUDED_NAMES = {'.DS_Store', '__pycache__', 'models', '.git', '.env'}
EXCLUDED_SUFFIXES = {'.pyc', '.pyo', '.pem', '.key', '.crt', '.p12', '.pfx', '.log'}
MODEL_LABELS = ('A', 'B', 'C', 'AB')


def validate_glb(path: Path) -> None:
    raw = path.read_bytes()
    magic, version, total_len = struct.unpack('<4sII', raw[:12])
    assert magic == b'glTF', f'{path.name}: cabecera inválida ({magic!r})'
    assert version == 2, f'{path.name}: versión glTF != 2 ({version})'
    assert total_len == len(raw), f'{path.name}: longitud declarada {total_len} != {len(raw)}'

    jlen, jtype = struct.unpack('<I4s', raw[12:20])
    assert jtype == b'JSON' and jlen % 4 == 0, f'{path.name}: chunk JSON mal alineado'
    obj = json.loads(raw[20:20 + jlen].decode('utf-8'))

    blen, btype = struct.unpack('<I4s', raw[20 + jlen:28 + jlen])
    assert btype == b'BIN\x00' and blen % 4 == 0, f'{path.name}: chunk BIN mal alineado'
    bdata = raw[28 + jlen:]
    assert len(bdata) == blen, f'{path.name}: tamaño BIN {len(bdata)} != {blen}'

    mins = [min(a['min'][i] for a in obj['accessors'][0::2]) for i in range(3)]
    maxs = [max(a['max'][i] for a in obj['accessors'][0::2]) for i in range(3)]
    dims = [round(mx - mn, 4) for mn, mx in zip(mins, maxs)]
    assert dims == [0.52, 0.1275, 0.32], f'{path.name}: dimensiones inesperadas {dims}'

    for prim in obj['meshes'][0]['primitives']:
        pos_acc = obj['accessors'][prim['attributes']['POSITION']]
        nrm_acc = obj['accessors'][prim['attributes']['NORMAL']]
        pos_bv = obj['bufferViews'][pos_acc['bufferView']]
        nrm_bv = obj['bufferViews'][nrm_acc['bufferView']]
        pos = [struct.unpack_from('<3f', bdata, pos_bv['byteOffset'] + 12 * i) for i in range(pos_acc['count'])]
        nrm = [struct.unpack_from('<3f', bdata, nrm_bv['byteOffset'] + 12 * i) for i in range(nrm_acc['count'])]
        for vec in pos + nrm:
            assert all(math.isfinite(c) for c in vec), f'{path.name}: valor NaN/Inf detectado'
        for i in range(0, len(pos), 3):
            p0, p1, p2 = pos[i], pos[i + 1], pos[i + 2]
            u = [p1[k] - p0[k] for k in range(3)]
            v = [p2[k] - p0[k] for k in range(3)]
            cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
            dot = sum(cross[k] * nrm[i][k] for k in range(3))
            assert dot > 0, f'{path.name}: triángulo con normal invertida'


def validate_offline_html(path: Path) -> None:
    text = path.read_text(encoding='utf-8')
    assert 'src="view.js"' not in text, 'Respaldo_3D.html aún referencia view.js externo'
    for label in MODEL_LABELS:
        assert f"'{label}.glb'" not in text, f'Respaldo_3D.html aún referencia {label}.glb externo'
    count_b64 = text.count('data:model/gltf-binary;base64,')
    assert count_b64 == len(MODEL_LABELS), (
        f'Se esperaban {len(MODEL_LABELS)} GLB embebidos, se encontraron {count_b64}'
    )


def build_zip(root: Path) -> Path:
    root_resolved = root.resolve()
    zip_path = root_resolved.parent / f'{root_resolved.name}.zip'
    with zipfile.ZipFile(zip_path, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for file_path in sorted(root_resolved.rglob('*')):
            if file_path.is_symlink() or not file_path.is_file():
                continue
            resolved = file_path.resolve()
            if not resolved.is_relative_to(root_resolved):
                continue
            rel = file_path.relative_to(root_resolved)
            if any(part in EXCLUDED_NAMES or part.startswith('.env') for part in rel.parts):
                continue
            if file_path.suffix.lower() in EXCLUDED_SUFFIXES:
                continue
            zf.write(resolved, rel.as_posix())

    with zipfile.ZipFile(zip_path, 'r') as zf:
        bad = zf.testzip()
        assert bad is None, f'ZIP corrupto en {bad}'
        count = len(zf.namelist())
    print(f'Empaquetado {zip_path.name} ({zip_path.stat().st_size:,} bytes, {count} archivos)')
    return zip_path


def main() -> None:
    root = Path(__file__).resolve().parent
    web_dir = root / 'web'

    print('1) Generando modelos GLB...')
    generar.main()

    print('2) Validando modelos GLB...')
    for label in MODEL_LABELS:
        validate_glb(web_dir / f'{label}.glb')
    print('   OK: A.glb, B.glb, C.glb y AB.glb válidos.')

    print('3) Generando y validando Respaldo_3D.html...')
    offline_path = empaquetar.build_offline_html()
    validate_offline_html(offline_path)
    print('   OK: Respaldo_3D.html autocontenido y válido.')

    print('4) Reconstruyendo archivo ZIP...')
    build_zip(root)
    print('Todo listo.')


if __name__ == '__main__':
    main()
