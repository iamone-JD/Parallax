"""Empaqueta web/index.html, web/view.js y los .glb en un único Respaldo_3D.html offline.

Uso:
    python3 empaquetar.py   (macOS / Linux)
    py empaquetar.py        (Windows)
"""

import base64
from pathlib import Path

MODEL_LABELS = ('AB', 'A', 'B', 'C')


def build_offline_html() -> Path:
    root = Path(__file__).resolve().parent
    web_dir = root / 'web'

    html = (web_dir / 'index.html').read_text(encoding='utf-8')
    view_js = (web_dir / 'view.js').read_text(encoding='utf-8').replace('</script', '<\\/script')

    needle = 'src="view.js">'
    if needle not in html:
        raise RuntimeError(f'No se encontró {needle!r} en web/index.html')
    html = html.replace(needle, '>' + view_js + '\n', 1)

    for label in MODEL_LABELS:
        token = f"'{label}.glb'"
        if token not in html:
            raise RuntimeError(f'No se encontró {token} en web/index.html')
        b64 = base64.b64encode((web_dir / f'{label}.glb').read_bytes()).decode('ascii')
        html = html.replace(token, f"'data:model/gltf-binary;base64,{b64}'")

    out_path = root / 'Respaldo_3D.html'
    out_path.write_text(html, encoding='utf-8')
    print(f'Empaquetado {out_path.name} ({out_path.stat().st_size:,} bytes)')
    return out_path


if __name__ == '__main__':
    build_offline_html()
