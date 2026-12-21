"""Sync correctness: the faults the paper measured as E5 and E6, and their fixes."""
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)
WEB_A = {'X-Client-Id': 'a', 'X-Client-Kind': 'web', 'X-Client-Name': 'Aaryamann'}
WEB_B = {'X-Client-Id': 'b', 'X-Client-Kind': 'web', 'X-Client-Name': 'Gopal'}
SENSOR = {'X-Client-Id': 'esp32-1', 'X-Client-Kind': 'sensor'}


def valve(project_id):
    body = {'id': f'{project_id[:8]}-valve', 'type': 'valve', 'name': 'Valve', 'position': [0, 0, 0],
            'ports': [], 'properties': {'rotation3': [0, 0, 0]}}
    return client.post(f'/projects/{project_id}/components', json=body, headers=WEB_A).json()


def project():
    return client.post('/projects', json={'name': 'Sync'}).json()['id']


def url(project_id, component_id=''):
    return f'/projects/{project_id}/components/{component_id}'


# ---- revisions (E5: lost updates) ------------------------------------------
def test_new_part_starts_at_revision_1_with_its_origin():
    part = valve(project())
    assert part['revision'] == 1
    assert part['origin'] == {'client_id': 'a', 'kind': 'web', 'name': 'Aaryamann'}


def test_disjoint_patches_from_one_snapshot_both_survive():
    pid = project()
    part = valve(pid)
    a = client.patch(url(pid, part['id']), json={'open': False}, headers=WEB_A)
    b = client.patch(url(pid, part['id']), json={'material': 'Copper'}, headers=WEB_B)
    assert a.status_code == b.status_code == 200
    final = client.get(f'/projects/{pid}').json()['components'][0]
    assert (final['open'], final['material'], final['revision']) == (False, 'Copper', 3)


def test_stale_if_match_is_refused_with_the_current_part():
    pid = project()
    part = valve(pid)
    first = client.patch(url(pid, part['id']), json={'open': False}, headers={**WEB_A, 'If-Match': '"1"'})
    assert first.status_code == 200 and first.headers['etag'] == '"2"'
    stale = client.patch(url(pid, part['id']), json={'open': True}, headers={**WEB_B, 'If-Match': '"1"'})
    assert stale.status_code == 412
    detail = stale.json()['detail']
    assert detail['current']['open'] is False and detail['current']['revision'] == 2
    assert detail['current']['origin']['name'] == 'Aaryamann'


def test_stale_full_put_is_refused_too():
    pid = project()
    part = valve(pid)
    client.patch(url(pid, part['id']), json={'open': False}, headers=WEB_A)
    body = {k: part[k] for k in ('type', 'name', 'position', 'ports', 'properties')}
    response = client.put(url(pid, part['id']), json={**body, 'material': 'Copper'}, headers={**WEB_B, 'If-Match': '1'})
    assert response.status_code == 412


def test_put_without_if_match_still_works_for_old_clients():
    pid = project()
    part = valve(pid)
    body = {k: part[k] for k in ('type', 'name', 'position', 'ports', 'properties')}
    response = client.put(url(pid, part['id']), json={**body, 'name': 'Main valve'})
    assert response.status_code == 200 and response.json()['revision'] == 2


def test_malformed_if_match_is_a_client_error():
    pid = project()
    part = valve(pid)
    assert client.patch(url(pid, part['id']), json={'open': False}, headers={'If-Match': 'yesterday'}).status_code == 400


def test_patch_merges_properties_instead_of_replacing_them():
    pid = project()
    part = valve(pid)
    client.patch(url(pid, part['id']), json={'properties': {'ageDays': 30}}, headers=WEB_A)
    props = client.get(f'/projects/{pid}').json()['components'][0]['properties']
    assert props == {'rotation3': [0, 0, 0], 'ageDays': 30}


# ---- field ownership --------------------------------------------------------
def test_sensor_may_write_telemetry_fields():
    pid = project()
    part = valve(pid)
    response = client.patch(url(pid, part['id']), json={'properties': {'measured_pressure': 37.5, 'quality': 'good'}},
                            headers=SENSOR)
    assert response.status_code == 200
    assert response.json()['origin']['kind'] == 'sensor'


def test_sensor_may_not_write_user_fields():
    pid = project()
    part = valve(pid)
    assert client.patch(url(pid, part['id']), json={'open': False}, headers=SENSOR).status_code == 403
    assert client.patch(url(pid, part['id']), json={'properties': {'ageDays': 1}}, headers=SENSOR).status_code == 403
    body = {k: part[k] for k in ('type', 'name', 'position', 'ports', 'properties')}
    assert client.put(url(pid, part['id']), json=body, headers=SENSOR).status_code == 403


def test_user_may_not_write_telemetry_fields():
    pid = project()
    part = valve(pid)
    response = client.patch(url(pid, part['id']), json={'properties': {'measured_flow': 9}}, headers=WEB_A)
    assert response.status_code == 403


def test_users_full_put_keeps_the_sensors_readings():
    pid = project()
    part = valve(pid)
    client.patch(url(pid, part['id']), json={'properties': {'measured_pressure': 37.5}}, headers=SENSOR)
    # A web client that read the part before the reading arrived writes the whole row back.
    body = {k: part[k] for k in ('type', 'name', 'position', 'ports')}
    body['properties'] = {'rotation3': [0, 0, 0], 'measured_pressure': 0}
    client.put(url(pid, part['id']), json={**body, 'name': 'Renamed'}, headers=WEB_B)
    props = client.get(f'/projects/{pid}').json()['components'][0]['properties']
    assert props['measured_pressure'] == 37.5


# ---- ordered log and replay (E5: reconnect gap) -----------------------------
def test_every_change_gets_the_next_sequence_number():
    pid = project()
    part = valve(pid)
    client.patch(url(pid, part['id']), json={'open': False}, headers=WEB_A)
    client.delete(url(pid, part['id']), headers=WEB_B)
    events = client.get(f'/projects/{pid}/events').json()
    assert [e['seq'] for e in events] == [1, 2, 3]
    assert [e['type'] for e in events] == ['component_added', 'component_updated', 'component_removed']
    assert events[2]['origin']['client_id'] == 'b'
    assert client.get(f'/projects/{pid}').json()['seq'] == 3


def test_events_since_returns_only_the_gap():
    pid = project()
    part = valve(pid)
    for name in ('one', 'two', 'three'):
        client.patch(url(pid, part['id']), json={'name': name})
    gap = client.get(f'/projects/{pid}/events', params={'since': 2}).json()
    assert [(e['seq'], e['payload']['name']) for e in gap] == [(3, 'two'), (4, 'three')]


def test_socket_replays_missed_events_then_goes_live():
    pid = project()
    part = valve(pid)                                     # seq 1, seen by the client
    client.patch(url(pid, part['id']), json={'name': 'missed while offline'})  # seq 2
    with client.websocket_connect(f'/ws/projects/{pid}?since=1') as socket:
        replayed = socket.receive_json()
        assert (replayed['seq'], replayed['payload']['name'], replayed['version']) == (2, 'missed while offline', 2)
        done = socket.receive_json()
        assert done['type'] == 'replay_complete' and done['seq'] == 2
        client.patch(url(pid, part['id']), json={'name': 'live'})
        live = socket.receive_json()
        assert (live['seq'], live['payload']['name']) == (3, 'live')


def test_fresh_socket_skips_history():
    pid = project()
    valve(pid)
    with client.websocket_connect(f'/ws/projects/{pid}') as socket:
        assert socket.receive_json() == {'version': 2, 'type': 'replay_complete', 'seq': 1, 'payload': {}}


def test_reset_is_one_event_carrying_the_new_network():
    pid = project()
    valve(pid)
    reset = client.post(f'/projects/{pid}/reset', json={'components': [], 'connections': []}).json()
    events = client.get(f'/projects/{pid}/events', params={'since': 1}).json()
    assert [e['type'] for e in events] == ['project_reset']
    assert reset['seq'] == events[0]['seq'] == 2


# ---- broadcast isolation (E6) -----------------------------------------------
def test_presence_is_relayed_but_not_stored():
    pid = project()
    with client.websocket_connect(f'/ws/projects/{pid}') as a, client.websocket_connect(f'/ws/projects/{pid}') as b:
        a.receive_json(), b.receive_json()  # replay_complete
        a.send_json({'version': 2, 'type': 'presence', 'project_id': pid, 'payload': {'id': 'a', 'name': 'A'}})
        relayed = b.receive_json()
        assert relayed['type'] == 'presence' and relayed['seq'] is None
    assert client.get(f'/projects/{pid}/events').json() == []


def test_clients_cannot_forge_state_events_over_the_socket():
    pid = project()
    with client.websocket_connect(f'/ws/projects/{pid}') as a, client.websocket_connect(f'/ws/projects/{pid}') as b:
        a.receive_json(), b.receive_json()
        a.send_json({'version': 2, 'type': 'component_removed', 'project_id': pid, 'payload': {'component_id': 'x'}})
        a.send_json({'version': 2, 'type': 'presence', 'project_id': pid, 'payload': {'id': 'a'}})
        assert b.receive_json()['type'] == 'presence'  # the forged event was dropped


def test_a_dead_subscriber_never_fails_a_write():
    from app.events import Subscriber, hub

    class Broken:
        async def send_json(self, message):
            raise RuntimeError('socket gone')

        async def close(self):
            pass

    pid = project()
    dead = Subscriber(Broken())
    hub.add(pid, dead)
    for i in range(50):
        assert client.post(f'/projects/{pid}/components', json={
            'type': 'pipe', 'name': f'p{i}', 'position': [i, 0, 0]}).status_code == 200


def test_a_stalled_subscriber_is_dropped_not_waited_on():
    from app.events import QUEUE_LIMIT, Subscriber, hub

    class Stalled:
        async def send_json(self, message):
            raise AssertionError('never scheduled in this test')

    pid = project()
    slow = Subscriber(Stalled())  # no sender task: its queue only fills
    hub.add(pid, slow)
    for i in range(QUEUE_LIMIT + 1):
        hub.publish(pid, {'seq': i})
    assert hub.count(pid) == 0


def test_since_zero_replays_everything():
    pid = project()
    valve(pid)
    with client.websocket_connect(f'/ws/projects/{pid}?since=0') as socket:
        assert socket.receive_json()['seq'] == 1
        assert socket.receive_json()['type'] == 'replay_complete'


def test_every_publishing_route_runs_on_the_event_loop():
    """A sync route runs in a thread pool, where publish order could differ from seq order."""
    import inspect
    from fastapi.routing import APIRoute
    from app import main
    source = inspect.getsource(main)
    for route in main.app.routes:
        if isinstance(route, APIRoute) and 'commit_and_publish' in inspect.getsource(route.endpoint):
            assert inspect.iscoroutinefunction(route.endpoint), route.path
    assert source.count('commit_and_publish(') > 5
