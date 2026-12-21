#!/usr/bin/env python3
"""Write the API contract to shared/openapi.json (or check it with --check).

The OpenAPI document is the contract every client codes against. CI runs this
with --check, so an API change that is not committed to the contract fails.
"""
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.environ.setdefault('DATABASE_URL', 'sqlite:///:memory:')
sys.path.insert(0, str(ROOT / 'backend'))

from app.main import app  # noqa: E402

target = ROOT / 'shared' / 'openapi.json'
document = json.dumps(app.openapi(), indent=2, sort_keys=True) + '\n'
if '--check' in sys.argv:
    if not target.exists() or target.read_text(encoding='utf-8') != document:
        print('shared/openapi.json is out of date: run python scripts/export_openapi.py and commit it.')
        sys.exit(1)
    print('shared/openapi.json is up to date.')
else:
    target.write_text(document, encoding='utf-8')
    print(f'wrote {target.relative_to(ROOT)}')
