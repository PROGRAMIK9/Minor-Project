from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def new_project():
    return client.post('/projects', json={'name': 'Test'}).json()['id']


def seed(project_id, components, connections):
    for c in components:
        body = {k: v for k, v in c.items() if k != 'rotation3'}
        body['id'] = f"{project_id[:8]}-{c['id']}"  # component ids are global primary keys
        body['properties'] = {'rotation3': c['rotation3']}
        assert client.post(f'/projects/{project_id}/components', json=body).status_code == 200
    for edge in connections:
        edge = {**edge, 'from_component': f"{project_id[:8]}-{edge['from_component']}",
                'to_component': f"{project_id[:8]}-{edge['to_component']}"}
        assert client.post(f'/projects/{project_id}/connections', json=edge).status_code == 200


def test_health():
    assert client.get('/health').json()['status'] == 'ok'


def test_connection_without_ports_is_rejected():
    project_id = new_project()
    response = client.post(f'/projects/{project_id}/connections',
                           json={'from_component': 'a', 'to_component': 'b', 'to_port': 'inlet'})
    assert response.status_code == 422


def test_connection_gets_an_id_when_none_is_sent():
    project_id = new_project()
    response = client.post(f'/projects/{project_id}/connections',
                           json={'from_component': 'a', 'from_port': 'outlet', 'to_component': 'b', 'to_port': 'inlet'})
    assert response.status_code == 200
    assert response.json()['id']


def test_simulate_round_trip(starter):
    project_id = new_project()
    seed(project_id, *starter)
    result = client.post(f'/projects/{project_id}/simulate', json={'source_pressure': 150}).json()
    assert result['diagnostic']['root_cause']['type'] == 'pipe'
    assert client.get(f'/projects/{project_id}/diagnostics').json() == result['diagnostic']


def test_simulate_rejects_out_of_range_pressure():
    project_id = new_project()
    assert client.post(f'/projects/{project_id}/simulate', json={'source_pressure': 500}).status_code == 422


def test_deleting_a_component_removes_its_connections(starter):
    project_id = new_project()
    seed(project_id, *starter)
    client.delete(f'/projects/{project_id}/components/{project_id[:8]}-valve-main')
    project = client.get(f'/projects/{project_id}').json()
    assert len(project['components']) == 4
    assert all('valve-main' not in (c['from_component'] + c['to_component']) for c in project['connections'])


def test_reset_replaces_the_network_in_one_request(starter):
    project_id = new_project()
    seed(project_id, *starter)
    components, connections = starter
    body = {
        'components': [{**{k: v for k, v in c.items() if k != 'rotation3'}, 'id': f"{project_id[:8]}-r-{c['id']}"} for c in components[:2]],
        'connections': [{**connections[0], 'from_component': f"{project_id[:8]}-r-tank-main", 'to_component': f"{project_id[:8]}-r-pipe-main"}],
        'source_pressure': 55,
    }
    project = client.post(f'/projects/{project_id}/reset', json=body).json()
    assert len(project['components']) == 2
    assert len(project['connections']) == 1
    assert project['source_pressure'] == 55


def test_reset_without_a_body_clears_the_project(starter):
    project_id = new_project()
    seed(project_id, *starter)
    project = client.post(f'/projects/{project_id}/reset').json()
    assert project['components'] == [] and project['connections'] == []


def test_reposting_a_connection_id_updates_it(starter):
    project_id = new_project()
    seed(project_id, *starter)
    edge = {'id': f'{project_id[:8]}-edge', 'from_component': 'a', 'from_port': 'outlet', 'to_component': 'b', 'to_port': 'inlet'}
    assert client.post(f'/projects/{project_id}/connections', json=edge).status_code == 200
    moved = {**edge, 'to_port': 'outlet'}
    assert client.post(f'/projects/{project_id}/connections', json=moved).json()['to_port'] == 'outlet'
    stored = [c for c in client.get(f'/projects/{project_id}').json()['connections'] if c['id'] == edge['id']]
    assert len(stored) == 1 and stored[0]['to_port'] == 'outlet'


def test_catalog_is_served_as_the_shared_file():
    import json
    from pathlib import Path
    shared = json.loads((Path(__file__).parents[2] / 'shared/catalog.json').read_text())
    served = client.get('/catalog').json()
    assert served == shared
    assert {f['name'] for f in served['fluids']['list']} >= {'Fresh water', 'Diesel', 'Natural gas'}


def test_join_page_hands_the_project_to_the_app():
    project = new_project()
    page = client.get(f'/join?project={project}')
    assert page.status_code == 200 and page.headers['content-type'].startswith('text/html')
    # The app link names the service as the device reached it, so it works on any network.
    assert f'pipelab://join?api=http%3A%2F%2Ftestserver&amp;project={project}' in page.text
    assert 'scheme=pipelab;package=org.pipelab.xr' in page.text
    assert client.get('/join?project=nope').status_code == 404


def test_network_lists_addresses_devices_can_use():
    from app import network
    info = client.get('/network').json()
    assert set(info) == {'public_url', 'addresses', 'suggested'}
    for a in info['addresses']:
        assert a['url'].startswith('http://') and not a['url'].startswith('http://127.')
        assert isinstance(a['reachable'], bool)
    assert all(network._usable(ip) for ip in network.lan_addresses())
    assert not network._usable('127.0.0.1') and not network._usable('169.254.1.2')
