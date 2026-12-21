"""Port world positions must match the renderer (shared/fixtures, generated with Three.js)."""
import json
from pathlib import Path

import pytest

from app.simulation import port_world_position

FIXTURE = json.loads((Path(__file__).parents[2] / 'shared/fixtures/port-world-positions.json').read_text())


@pytest.mark.parametrize('case', FIXTURE['cases'], ids=[c['name'] for c in FIXTURE['cases']])
def test_port_world_position_matches_renderer(case):
    component = {'position': case['position'], 'rotation3': case['rotation3']}
    actual = port_world_position(component, {'position': case['port']})
    assert actual == pytest.approx(case['expected'], abs=FIXTURE['tolerance'])
