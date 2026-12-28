"""Run from backend/: python -m unittest discover -s tests -t ."""
import unittest
from math import pi
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from app import models
from app.database import Base
from app.simulation import port_world_position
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

if __name__ == '__main__': unittest.main()
