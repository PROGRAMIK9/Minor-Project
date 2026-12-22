from app import catalog


def test_every_part_has_ports_and_a_rating():
    for part in catalog.load()['parts']:
        assert part['ports'], part['type']
        assert part['properties']['maxPressure'] > 0, part['type']


def test_default_pressure_loss_matches_the_paper():
    # Paper Sec. IV-B: 2 psi for a pipe and 1 psi for a valve by default.
    assert catalog.default_pressure_loss('pipe') == 2
    assert catalog.default_pressure_loss('valve') == 1
    assert catalog.default_pressure_loss('tank') == 0


def test_unknown_material_falls_back_to_the_first():
    assert catalog.material('unobtainium')['name'] == catalog.load()['materials'][0]['name']
    assert catalog.material('cast IRON')['hazenWilliamsC'] == 100


def test_material_look_and_hydraulic_roughness_stay_separate():
    """`roughness` is the renderer's 0-1 PBR value; `absoluteRoughness` is the pipe wall's, in metres."""
    from app.catalog import load
    for m in load()['materials']:
        assert .01 <= m['roughness'] <= 1, m['name']
        assert 0 < m['absoluteRoughness'] < 1e-3, m['name']
