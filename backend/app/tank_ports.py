"""The tank has one port: the mouth of its side nozzle, where pipes rise from.

Keep the value in step with `ports('tank')` in src/domain/catalog.ts.
"""
from sqlalchemy.orm import Session
from . import models
from .simulation import rotate_local

TANK_PORT_POSITION = [.59, .25, 0]
TANK_PORT_VECTOR = [0, 1, 0]
LEGACY_POSITION = [.59, 0, 1]

def _same(a, b) -> bool:
    return bool(a) and len(a) == 3 and all(abs(x - y) < 1e-6 for x, y in zip(a, b))

def is_legacy(port: dict) -> bool:
    return port.get('id') == 'inlet' and _same(port.get('position'), LEGACY_POSITION)

def normalize_tank_ports(ports: list[dict]) -> list[dict]:
    """Correct known old values; a deliberately different port is left alone."""
    result = []
    for port in ports or []:
        known = port.get('id') == 'inlet' and (is_legacy(port) or _same(port.get('position'), TANK_PORT_POSITION))
        result.append({**port, 'position': list(TANK_PORT_POSITION), 'vector': list(TANK_PORT_VECTOR)} if known else port)
    return result

def migrate_tank_ports(db: Session) -> int:
    """Upgrade saved tanks. A connected tank shifts so its joint stays where it was. Safe to rerun."""
    changed = 0
    for tank in db.query(models.ProjectComponent).filter_by(type='tank').all():
        ports = normalize_tank_ports(tank.ports)
        if ports == tank.ports: continue
        connected = db.query(models.Connection).filter(
            ((models.Connection.from_component == tank.id) & (models.Connection.from_port == 'inlet')) |
            ((models.Connection.to_component == tank.id) & (models.Connection.to_port == 'inlet'))).first()
        if connected and any(is_legacy(port) for port in tank.ports):
            rotation = (tank.properties or {}).get('rotation3') or [0, tank.rotation, 0]
            shift = rotate_local([a - b for a, b in zip(LEGACY_POSITION, TANK_PORT_POSITION)], rotation)
            tank.position = [round(a + b, 9) for a, b in zip(tank.position, shift)]
        tank.ports = ports
        changed += 1
    if changed: db.commit()
    return changed
