"""The EPANET export must be the network /simulate solves: reading it back into EPANET gives the same flows."""
import tempfile
from pathlib import Path

import pytest
from test_api import client, new_project, seed

wntr = pytest.importorskip('wntr')


def test_exported_inp_resolves_to_the_same_flows(starter):
    project_id = new_project()
    seed(project_id, *starter)
    response = client.get(f'/projects/{project_id}/export.inp', params={'source_pressure': 40})
    assert response.status_code == 200
    assert response.headers['content-disposition'] == 'attachment; filename="test.inp"'
    text = response.text
    assert '[PIPES]' in text and '[EMITTERS]' in text and 'D-W' in text
    # Every part is named in [TAGS], so the file reads against the scene.
    for part in ('tank-main', 'pipe-main', 'valve-main', 'pipe-upper', 'tap-main'):
        assert f'{project_id[:8]}-{part}' in text

    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / 'network.inp'
        path.write_text(text)
        wn = wntr.network.WaterNetworkModel(str(path))
        results = wntr.sim.EpanetSimulator(wn).run_sim(file_prefix=str(Path(tmp) / 'run'))
    supplied = sum(-results.node['demand'].iloc[0][r] for r in wn.reservoir_name_list) * 60000  # L/min

    solved = client.post(f'/projects/{project_id}/simulate', json={'source_pressure': 40}).json()
    tap = next(c for c in solved['components'] if c['id'].endswith('tap-main'))
    assert supplied == pytest.approx(tap['flow'], rel=1e-4)
    assert supplied == pytest.approx(solved['hydraulics']['source_flow'], rel=1e-4)


def test_export_of_an_unknown_project_is_404():
    assert client.get('/projects/nope/export.inp').status_code == 404
