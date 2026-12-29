"""Run from backend/: python -m unittest discover -s tests -t ."""
import unittest
from math import cos, pi, sin
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from pydantic import ValidationError
from app import models
from app.database import Base
from app.schemas import Port
from app.simulation import connection_is_sealed, port_world_position, run_simulation
from app.tank_ports import LEGACY_POSITION, TANK_PORT_POSITION, TANK_PORT_VECTOR, migrate_tank_ports

# (rotation3, local, expected) computed with three.js 0.172 Vector3.applyEuler, order "XYZ".
THREE_CASES = [
    ([.7, -.4, 1.1], [-1, .2, .3], [-.698786465, -.631747018, -.492537493]),
    ([pi/2, pi/2, 0], [1, 0, 0], [0, 1, 0]),
    ([-2.2, .9, 2.6], [.34, .25, .23], [-.08104621, .404644993, -.246361404]),
    ([0, 1, 0], [1, 0, -.62], [.018590295, 0, -1.176458414]),
]

class GeometryTest(unittest.TestCase):
    def test_rotation_matches_three(self):
        for rotation, local, expected in THREE_CASES:
            world = port_world_position({'position': [10, 20, 30], 'rotation3': rotation}, {'position': local})
            for got, want in zip(world, [10+expected[0], 20+expected[1], 30+expected[2]]):
                self.assertAlmostEqual(got, want, places=7)

    def test_saved_tanks_are_upgraded_once_without_breaking_joints(self):
        engine = create_engine('sqlite://'); Base.metadata.create_all(engine)
        with Session(engine) as db:
            db.add(models.Project(id='p'))
            def tank(key, port):
                db.add(models.ProjectComponent(id=key, project_id='p', type='tank', name=key, position=[1, 2, 3], properties={'rotation3': [.3, .8, -.5]}, ports=[{'id': 'inlet', 'position': port, 'vector': [1, 0, 1], 'diameter': .25}]))
            tank('joined', LEGACY_POSITION); tank('loose', LEGACY_POSITION); tank('starter', [.59, .25, 0]); tank('custom', [0, 5, 0])
            db.add(models.Connection(project_id='p', from_component='joined', from_port='inlet', to_component='x', to_port='inlet')); db.commit()
            as_dict = lambda c: {'position': c.position, 'rotation3': c.properties['rotation3']}
            joined = db.get(models.ProjectComponent, 'joined')
            before = port_world_position(as_dict(joined), joined.ports[0])
            self.assertEqual(migrate_tank_ports(db), 3)
            for got, want in zip(port_world_position(as_dict(joined), joined.ports[0]), before): self.assertAlmostEqual(got, want, places=7)
            for key in ('joined', 'loose', 'starter'):
                port = db.get(models.ProjectComponent, key).ports[0]
                self.assertEqual((port['position'], port['vector']), (TANK_PORT_POSITION, TANK_PORT_VECTOR))
                if key != 'joined': self.assertEqual(db.get(models.ProjectComponent, key).position, [1, 2, 3])
            self.assertEqual(db.get(models.ProjectComponent, 'custom').ports[0]['position'], [0, 5, 0])
            self.assertEqual(migrate_tank_ports(db), 0)
        engine.dispose()

def part(key, type_, position, rotation3=(0, 0, 0), reach=1):
    ports = [{'id': 'inlet', 'position': [.59, .25, 0], 'vector': [0, 1, 0]}] if type_ == 'tank' else [
        {'id': 'inlet', 'position': [-reach, 0, 0], 'vector': [-1, 0, 0]}, {'id': 'outlet', 'position': [reach, 0, 0], 'vector': [1, 0, 0]}]
    return {'id': key, 'name': key, 'type': type_, 'position': list(position), 'rotation3': list(rotation3), 'max_pressure': 200, 'ports': ports}

def link(a, port_a, b, port_b): return {'from_component': a, 'from_port': port_a, 'to_component': b, 'to_port': port_b}

class JointTest(unittest.TestCase):
    """A tank with a pipe rising from it, then one more part on top."""
    def run_with(self, last):
        parts = [part('tank', 'tank', [-.59, -.25, 0]), part('rise', 'pipe', [0, 1, 0], [0, 0, pi/2]), last]
        result = run_simulation(parts, [link('tank', 'inlet', 'rise', 'inlet'), link('rise', 'outlet', 'last', 'inlet')], 40)
        return {c['id']: c for c in result['components']}, result

    def test_ends_that_face_each_other_pass_water(self):
        by_id, _ = self.run_with(part('last', 'pipe', [0, 3, 0], [0, 0, pi/2]))
        self.assertGreater(by_id['rise']['flow'], 0); self.assertGreater(by_id['last']['flow'], 0)

    def test_a_corner_without_an_elbow_leaks_instead(self):
        by_id, result = self.run_with(part('last', 'valve', [.39, 2, 0], reach=.39))
        self.assertEqual((by_id['last']['flow'], by_id['last']['pressure']), (0, 0))
        self.assertIn(('rise', 'outlet'), [(leak['component_id'], leak['port_id']) for leak in result['leaks']])
        self.assertIn('do not meet', result['diagnostic']['message'])

    def test_a_gap_stops_the_water(self):
        by_id, _ = self.run_with(part('last', 'pipe', [0, 3.3, 0], [0, 0, pi/2]))
        self.assertEqual(by_id['last']['flow'], 0)

    def seals(self, a, b, port_a='outlet', port_b='inlet'):
        return connection_is_sealed(link('a', port_a, 'b', port_b), {'a': a, 'b': b})

    def test_distance_limit(self):
        for gap, sealed in ((.199, True), (.201, False)):
            self.assertEqual(self.seals(part('a', 'pipe', [0, 0, 0]), part('b', 'pipe', [2 + gap, 0, 0])), sealed)

    def test_angle_limit(self):
        # The limit, -.9, is about 25.8 degrees from straight.
        for degrees, sealed in ((25, True), (27, False), (90, False), (180, False)):
            turn = degrees*pi/180
            self.assertEqual(self.seals(part('a', 'pipe', [0, 0, 0]), part('b', 'pipe', [1+cos(turn), sin(turn), 0], [0, 0, turn])), sealed, degrees)

    def test_turning_the_whole_joint_keeps_it_sealed(self):
        for rotation, _, _ in THREE_CASES:
            a = part('a', 'pipe', [0, 0, 0], rotation); b = part('b', 'pipe', [0, 0, 0], rotation)
            end, start = port_world_position(a, a['ports'][1]), port_world_position(b, b['ports'][0])
            b['position'] = [x-y for x, y in zip(end, start)]
            self.assertTrue(self.seals(a, b)); b['rotation3'] = [r+1 for r in rotation]; self.assertFalse(self.seals(a, b))

    def test_a_port_without_a_direction_uses_its_place(self):
        for vector in ([0, 0, 0], None):
            a = part('a', 'pipe', [0, 0, 0]); a['ports'][1]['vector'] = vector
            self.assertTrue(self.seals(a, part('b', 'pipe', [2, 0, 0])))
        a['ports'][1]['position'] = [0, 0, 0]  # neither: along x
        self.assertTrue(self.seals(a, part('b', 'pipe', [1, 0, 0])))

    def test_links_to_missing_parts_or_ports_are_not_sealed(self):
        a, b = part('a', 'pipe', [0, 0, 0]), part('b', 'pipe', [2, 0, 0])
        self.assertFalse(connection_is_sealed(link('a', 'outlet', 'b', 'inlet'), {'a': a}))
        self.assertFalse(self.seals(a, b, port_b='gone'))

    def test_a_closed_valve_and_a_loop(self):
        parts = [part('tank', 'tank', [-1.59, -.25, 0]), part('valve', 'valve', [0, 0, 0]), part('last', 'pipe', [2, 0, 0])]
        parts[0]['rotation3'] = [0, 0, -pi/2]; parts[0]['position'] = [-1.25, .59, 0]
        links = [link('tank', 'inlet', 'valve', 'inlet'), link('valve', 'outlet', 'last', 'inlet'), link('last', 'inlet', 'valve', 'outlet')]
        for is_open in (True, False):
            parts[1]['open'] = is_open
            pressure = {c['id']: c['pressure'] for c in run_simulation(parts, links, 40)['components']}
            self.assertGreater(pressure['valve'], 0); self.assertEqual(pressure['last'] > 0, is_open)

    def test_a_burst_part_cuts_off_the_rest_and_stays_burst(self):
        def network(burst=False, limit=70):
            parts = [part('tank', 'tank', [-1.25, .59, 0]), part('first', 'pipe', [0, 0, 0]), part('last', 'pipe', [2, 0, 0])]
            parts[0]['rotation3'] = [0, 0, -pi/2]
            for p in parts: p['max_pressure'] = 300
            parts[1].update(max_pressure=limit, burst=burst)
            return parts, [link('tank', 'inlet', 'first', 'inlet'), link('first', 'outlet', 'last', 'inlet')]
        def run(pressure, may_burst=True, **kw):
            result = run_simulation(*network(**kw), pressure, may_burst)
            by_id = {c['id']: c for c in result['components']}
            return by_id['first']['burst'], by_id['last']['pressure'] > 0, [l['kind'] for l in result['leaks'] if l['component_id'] == 'first'], result
        self.assertEqual(run(72)[:3], (False, True, []))  # 70 at the part: exactly its limit
        burst, wet, leaks, result = run(100)
        self.assertEqual((burst, wet, leaks), (True, False, ['break']))
        self.assertEqual([c['id'] for c in result['diagnostic']['secondary_effects']], ['last'])
        self.assertIn('burst', result['diagnostic']['message'])
        self.assertEqual(run(20, burst=True)[:3], (True, False, ['break']))
        self.assertEqual(run(0, burst=True)[:3], (True, False, []))
        self.assertEqual(run(100, may_burst=False)[:2], (False, True))

    def test_port_vectors_need_three_numbers(self):
        for bad in ([], [1, 0], [1, 0, 0, 0], [float('nan'), 0, 0]):
            for field in ('position', 'vector'):
                with self.assertRaises(ValidationError): Port(id='x', **{field: bad})

if __name__ == '__main__': unittest.main()
