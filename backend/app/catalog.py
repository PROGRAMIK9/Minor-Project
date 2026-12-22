"""Parts, materials and sizes from shared/catalog.json, the file every client reads."""
import json
import os
from functools import lru_cache
from pathlib import Path


def _catalog_path() -> Path:
    override = os.getenv('PIPELAB_CATALOG')
    if override:
        return Path(override)
    here = Path(__file__).resolve()
    # Repo checkout: <repo>/backend/app/catalog.py; container: /app/app/catalog.py
    for root in (here.parents[2], here.parents[1]):
        candidate = root / 'shared' / 'catalog.json'
        if candidate.exists():
            return candidate
    raise FileNotFoundError('shared/catalog.json not found; set PIPELAB_CATALOG')


@lru_cache(maxsize=1)
def load() -> dict:
    return json.loads(_catalog_path().read_text(encoding='utf-8'))


def part(kind: str) -> dict | None:
    return next((p for p in load()['parts'] if p['type'] == kind), None)


def material(name: str) -> dict:
    materials = load()['materials']
    return next((m for m in materials if m['name'].lower() == str(name).lower()), materials[0])


def default_pressure_loss(kind: str) -> float:
    found = part(kind)
    return float(found['properties'].get('pressureLoss', 0)) if found else 0.0


def fluid(name: str | None) -> dict:
    """A fluid's properties by name; unknown or missing names are fresh water."""
    fluids = load()['fluids']['list']
    return next((f for f in fluids if f['name'].lower() == str(name or '').lower()), fluids[0])


def fluid_conditions() -> tuple[float, float]:
    """(temperature K, atmospheric pressure Pa) every fluid's properties are given at."""
    block = load()['fluids']
    return float(block['temperature']), float(block['atmosphere'])
