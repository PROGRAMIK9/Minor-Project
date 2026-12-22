import asyncio
import os
import re
from urllib.parse import unquote

from starlette.concurrency import run_in_threadpool
from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from html import escape
from urllib.parse import quote

from fastapi.responses import HTMLResponse, JSONResponse, PlainTextResponse
from sqlalchemy.orm import Session

from . import models
from .database import Base, SessionLocal, engine, migrate
from .events import Subscriber, envelope, events_since, hub, record
from .schemas import (AssetCreate, ComponentCreate, ComponentPatch, ConnectionCreate, EventEnvelope,
                      ProjectCreate, ProjectUpdate, ResetRequest, SimulationRequest)
from .simulation import run_simulation

Base.metadata.create_all(bind=engine)
migrate()
app = FastAPI(title='PipeLab Digital Twin API', version='0.2.0')

# ---- access ---------------------------------------------------------------
# PIPELAB_CORS_ORIGINS: comma-separated allowed origins (default: any, for local dev).
# PIPELAB_TOKEN: when set, every request needs `Authorization: Bearer <token>`
# (WebSocket: `?token=<token>`). Unset keeps the API open for local development.
CORS_ORIGINS = [o.strip() for o in os.getenv('PIPELAB_CORS_ORIGINS', '*').split(',') if o.strip()]
TOKEN = os.getenv('PIPELAB_TOKEN')
app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS, allow_methods=['*'], allow_headers=['*'],
                   expose_headers=['ETag'])


@app.middleware('http')
async def require_token(request: Request, call_next):
    if TOKEN and request.method != 'OPTIONS' and request.url.path not in ('/health', '/docs', '/openapi.json'):
        if request.headers.get('authorization') != f'Bearer {TOKEN}':
            return JSONResponse({'detail': 'Missing or wrong project token'}, status_code=401)
    return await call_next(request)


# ---- helpers --------------------------------------------------------------
# Telemetry-owned fields live in properties and may only be written by a
# sensor origin; every other field is user-owned (paper Sec. III).
TELEMETRY_FIELDS = frozenset({'measured_pressure', 'measured_flow', 'pulse_count', 'quality', 'measured_at', 'sensor_seq'})
ORIGIN_KINDS = ('web', 'unity', 'sensor', 'script')


def db_session():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def client_origin(x_client_id: str | None = Header(None), x_client_kind: str | None = Header(None),
                  x_client_name: str | None = Header(None)) -> dict:
    kind = x_client_kind if x_client_kind in ORIGIN_KINDS else 'web'
    return {'client_id': (x_client_id or 'anonymous')[:64], 'kind': kind, 'name': unquote(x_client_name or '')[:48]}


def as_component(c):
    properties = c.properties or {}
    return {'id': c.id, 'type': c.type, 'name': c.name, 'position': c.position, 'rotation': c.rotation,
            'rotation3': properties.get('rotation3'), 'material': c.material, 'diameter': c.diameter,
            'length': c.length, 'max_pressure': c.max_pressure, 'pressure_loss': c.pressure_loss,
            'flow_resistance': c.flow_resistance, 'open': c.open, 'opening': c.opening, 'ports': c.ports,
            'properties': properties, 'fluid': properties.get('fluid', 'Fresh water'),
            'ageDays': properties.get('ageDays', 0), 'pressure': 0, 'flow': 0, 'status': 'normal',
            'revision': c.revision or 1, 'origin': c.origin or {}}


def as_connection(c):
    return {'id': c.id, 'from_component': c.from_component, 'from_port': c.from_port,
            'to_component': c.to_component, 'to_port': c.to_port}


def as_project(p):
    return {'id': p.id, 'name': p.name, 'source_pressure': p.source_pressure, 'seq': p.seq or 0,
            'components': [as_component(c) for c in p.components],
            'connections': [as_connection(c) for c in p.connections]}


def get_project_or_404(db: Session, project_id: str) -> models.Project:
    project = db.get(models.Project, project_id)
    if not project:
        raise HTTPException(404, 'Project not found')
    return project


def get_component_or_404(db: Session, project_id: str, component_id: str) -> models.ProjectComponent:
    component = db.query(models.ProjectComponent).filter_by(project_id=project_id, id=component_id).first()
    if not component:
        raise HTTPException(404, 'Component not found')
    return component


def parse_if_match(value: str | None) -> int | None:
    """Accept 3, "3" or W/"3"; None when the header is absent."""
    if value is None or value.strip() == '*':
        return None
    found = re.fullmatch(r'\s*(?:W/)?"?(\d+)"?\s*', value)
    if not found:
        raise HTTPException(400, 'If-Match must carry a component revision')
    return int(found.group(1))


def check_revision(component: models.ProjectComponent, if_match: str | None) -> None:
    expected = parse_if_match(if_match)
    if expected is not None and expected != (component.revision or 1):
        raise HTTPException(412, {'message': 'This part changed since you last read it.',
                                  'current': as_component(component)})


def commit_and_publish(db: Session, project: models.Project, kind: str, payload: dict, origin: dict) -> dict:
    """Store the change and its event in one transaction, then broadcast.

    Call only from `async def` routes: there is no await between commit and
    publish, so on one worker events are published in seq order. A sync route
    would run in a thread pool and could interleave.
    """
    event = record(db, project, kind, payload, origin)
    db.commit()
    message = envelope(event)
    hub.publish(project.id, message)
    return message


def with_etag(response: Response, component: dict) -> dict:
    response.headers['ETag'] = f'"{component["revision"]}"'
    return component


# ---- routes ---------------------------------------------------------------
@app.get('/health')
def health():
    return {'status': 'ok', 'api_version': 2}


@app.get('/network')
def get_network(request: Request):
    """The addresses phones and headsets can use to reach this service, each checked."""
    from . import network
    server = request.scope.get('server') or (None, 8000)
    return network.describe(int(server[1] or 8000))


@app.get('/join', response_class=HTMLResponse)
def join_page(project: str, request: Request, db: Session = Depends(db_session)):
    """
    What the "On device" QR code opens. A phone camera always opens an http link
    (it may ignore pipelab://), so this page hands over to the app. HoloLens reads
    the same URL straight from the code.
    """
    p = db.get(models.Project, project)
    if p is None:
        raise HTTPException(status_code=404, detail='Project not found')
    api = str(request.base_url).rstrip('/')
    query = f'api={quote(api, safe="")}&project={quote(project, safe="")}'
    app_link = f'pipelab://join?{query}'
    android = f'intent://join?{query}#Intent;scheme=pipelab;package=org.pipelab.xr;end'
    name = escape(p.name or 'Untitled system')
    return HTMLResponse(f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Open {name} in PipeLab XR</title>
<style>
  body {{ margin: 0; font: 16px/1.5 system-ui, sans-serif; background: #e8ebed; color: #0e1012; }}
  main {{ max-width: 420px; margin: 0 auto; padding: 32px 20px; }}
  small {{ font: 11px ui-monospace, monospace; letter-spacing: .08em; text-transform: uppercase; color: #7c838a; }}
  h1 {{ margin: 4px 0 8px; font-size: 26px; line-height: 1.1; }}
  a.open {{ display: block; margin: 24px 0 12px; padding: 14px; border-radius: 6px; background: #1d3bff; color: #fff;
           text-align: center; font-weight: 700; text-decoration: none; }}
  code {{ display: block; padding: 8px; border: 1px dashed #b7bec4; border-radius: 4px; font-size: 12px; word-break: break-all; }}
  p {{ color: #3b4046; }}
</style></head>
<body><main>
  <small>PipeLab XR</small>
  <h1>{name}</h1>
  <p>Open this project in the PipeLab XR app. It stays in sync with the web editor.</p>
  <a class="open" id="open" href="{escape(app_link)}">Open in PipeLab XR</a>
  <p>If nothing happens, install PipeLab XR first, or paste this link into the app's Join field:</p>
  <code>{escape(app_link)}</code>
</main>
<script>
  if (/Android/i.test(navigator.userAgent)) document.getElementById('open').href = {android!r};
</script>
</body></html>""")


@app.get('/catalog')
def get_catalog():
    """shared/catalog.json: parts, materials, sizes, fluids. XR clients read it so they never drift from the web."""
    from . import catalog
    return catalog.load()


@app.post('/projects')
def create_project(payload: ProjectCreate, db: Session = Depends(db_session)):
    project = models.Project(name=payload.name)
    db.add(project)
    db.commit()
    db.refresh(project)
    return as_project(project)


@app.get('/projects')
def list_projects(db: Session = Depends(db_session)):
    return [{'id': p.id, 'name': p.name, 'source_pressure': p.source_pressure} for p in db.query(models.Project).all()]


@app.get('/projects/{project_id}')
def get_project(project_id: str, db: Session = Depends(db_session)):
    return as_project(get_project_or_404(db, project_id))


@app.put('/projects/{project_id}')
async def update_project(project_id: str, payload: ProjectUpdate, db: Session = Depends(db_session),
                   origin: dict = Depends(client_origin)):
    p = get_project_or_404(db, project_id)
    if payload.name is not None:
        p.name = payload.name
    if payload.source_pressure is not None:
        p.source_pressure = payload.source_pressure
    commit_and_publish(db, p, 'project_updated', {'name': p.name, 'source_pressure': p.source_pressure}, origin)
    db.refresh(p)
    return as_project(p)


@app.get('/projects/{project_id}/events')
def list_events(project_id: str, since: int = 0, limit: int = 500, db: Session = Depends(db_session)):
    """Events after `since`, in order. A client that missed some replays them from here."""
    get_project_or_404(db, project_id)
    return [envelope(e) for e in events_since(db, project_id, since, min(max(limit, 1), 5000))]


@app.post('/projects/{project_id}/components')
async def add_component(project_id: str, payload: ComponentCreate, db: Session = Depends(db_session),
                        origin: dict = Depends(client_origin)):
    project = get_project_or_404(db, project_id)
    # Seeding is retried on startup and after reset. Fixed starter IDs must be
    # safe to submit more than once, so posting an existing ID updates it.
    c = db.get(models.ProjectComponent, payload.id) if payload.id else None
    if c and c.project_id != project_id:
        raise HTTPException(409, 'Component ID already belongs to another project')
    values = payload.model_dump(exclude={'id'})
    if c:
        for key, value in values.items():
            setattr(c, key, value)
        c.revision = (c.revision or 1) + 1
    else:
        c = models.ProjectComponent(project_id=project_id, **values, revision=1)
        if payload.id:
            c.id = payload.id
    c.origin = origin
    db.add(c)
    db.flush()
    component = as_component(c)
    commit_and_publish(db, project, 'component_added', component, origin)
    return component


@app.put('/projects/{project_id}/components/{component_id}')
async def update_component(project_id: str, component_id: str, payload: ComponentCreate, response: Response,
                           db: Session = Depends(db_session), origin: dict = Depends(client_origin),
                           if_match: str | None = Header(None)):
    """Replace a part. Send If-Match: <revision> to be refused (412) instead of overwriting a newer edit."""
    project = get_project_or_404(db, project_id)
    c = get_component_or_404(db, project_id, component_id)
    if origin['kind'] == 'sensor':
        raise HTTPException(403, 'Sensors may only write telemetry fields; use PATCH or the telemetry route')
    check_revision(c, if_match)
    values = payload.model_dump(exclude={'id'})
    # A user's full-row write never touches telemetry-owned fields.
    kept = {k: v for k, v in (c.properties or {}).items() if k in TELEMETRY_FIELDS}
    values['properties'] = {**{k: v for k, v in values['properties'].items() if k not in TELEMETRY_FIELDS}, **kept}
    for key, value in values.items():
        setattr(c, key, value)
    c.revision = (c.revision or 1) + 1
    c.origin = origin
    db.flush()
    component = as_component(c)
    commit_and_publish(db, project, 'component_updated', component, origin)
    return with_etag(response, component)


@app.patch('/projects/{project_id}/components/{component_id}')
async def patch_component(project_id: str, component_id: str, payload: ComponentPatch, response: Response,
                          db: Session = Depends(db_session), origin: dict = Depends(client_origin),
                          if_match: str | None = Header(None)):
    """Change only the given fields. `properties` is merged, not replaced.

    Field ownership: a sensor origin may change only telemetry fields, and any
    other origin may not change them (403). If-Match makes the write conditional.
    """
    project = get_project_or_404(db, project_id)
    c = get_component_or_404(db, project_id, component_id)
    check_revision(c, if_match)
    changes = payload.model_dump(exclude_unset=True, exclude={'id'})
    properties = changes.pop('properties', None) or {}
    telemetry = set(properties) & TELEMETRY_FIELDS
    if origin['kind'] == 'sensor':
        if changes or set(properties) - TELEMETRY_FIELDS:
            raise HTTPException(403, 'Sensors may only write telemetry fields: ' + ', '.join(sorted(TELEMETRY_FIELDS)))
    elif telemetry:
        raise HTTPException(403, f"Telemetry fields are owned by sensors: {', '.join(sorted(telemetry))}")
    for key, value in changes.items():
        setattr(c, key, value)
    if properties:
        c.properties = {**(c.properties or {}), **properties}
    c.revision = (c.revision or 1) + 1
    c.origin = origin
    db.flush()
    component = as_component(c)
    commit_and_publish(db, project, 'component_updated', component, origin)
    return with_etag(response, component)


@app.delete('/projects/{project_id}/components/{component_id}')
async def delete_component(project_id: str, component_id: str, db: Session = Depends(db_session),
                           origin: dict = Depends(client_origin), if_match: str | None = Header(None)):
    project = get_project_or_404(db, project_id)
    c = get_component_or_404(db, project_id, component_id)
    check_revision(c, if_match)
    (db.query(models.Connection).filter(models.Connection.project_id == project_id)
       .filter((models.Connection.from_component == component_id) | (models.Connection.to_component == component_id))
       .delete(synchronize_session=False))
    db.delete(c)
    commit_and_publish(db, project, 'component_removed', {'component_id': component_id}, origin)
    return {'ok': True}


@app.post('/projects/{project_id}/connections')
async def add_connection(project_id: str, payload: ConnectionCreate, db: Session = Depends(db_session),
                         origin: dict = Depends(client_origin)):
    project = get_project_or_404(db, project_id)
    c = db.get(models.Connection, payload.id) if payload.id else None
    if c and c.project_id != project_id:
        raise HTTPException(409, 'Connection ID already belongs to another project')
    values = payload.model_dump(exclude={'id'})
    if c:
        for key, value in values.items():
            setattr(c, key, value)
    else:
        c = models.Connection(project_id=project_id, **values)
        if payload.id:
            c.id = payload.id
    db.add(c)
    db.flush()
    connection = as_connection(c)
    commit_and_publish(db, project, 'connection_created', connection, origin)
    return connection


@app.delete('/projects/{project_id}/connections/{connection_id}')
async def delete_connection(project_id: str, connection_id: str, db: Session = Depends(db_session),
                            origin: dict = Depends(client_origin)):
    project = get_project_or_404(db, project_id)
    c = db.query(models.Connection).filter_by(project_id=project_id, id=connection_id).first()
    if not c:
        raise HTTPException(404, 'Connection not found')
    db.delete(c)
    commit_and_publish(db, project, 'connection_removed', {'connection_id': connection_id}, origin)
    return {'ok': True}


@app.post('/projects/{project_id}/simulate')
async def simulate_project(project_id: str, payload: SimulationRequest, db: Session = Depends(db_session),
                           origin: dict = Depends(client_origin)):
    p = get_project_or_404(db, project_id)
    # Solve off the event loop; nothing is committed or published until it returns.
    result = await run_in_threadpool(run_simulation, [as_component(c) for c in p.components],
                                     [as_connection(c) for c in p.connections], payload.source_pressure,
                                     payload.solver, payload.fluid)
    db.add(models.Simulation(project_id=project_id, source_pressure=payload.source_pressure, result=result))
    db.add(models.SimulationEvent(project_id=project_id, event_type='simulation_completed',
                                  payload={'pressure': payload.source_pressure, 'diagnostic': result['diagnostic'],
                                           'leaks': result['leaks']}))
    commit_and_publish(db, p, 'simulation_completed', result, origin)
    return result


@app.get('/projects/{project_id}/export.inp', response_class=PlainTextResponse,
         responses={200: {'content': {'text/plain': {}}}})
async def export_epanet(project_id: str, source_pressure: float | None = None, db: Session = Depends(db_session)):
    """The project as an EPANET 2.2 input file (SI units, Darcy-Weisbach), so its results can be checked in EPANET."""
    from .hydraulics import export_inp

    p = get_project_or_404(db, project_id)
    pressure = p.source_pressure if source_pressure is None else source_pressure
    text = await run_in_threadpool(export_inp, [as_component(c) for c in p.components],
                                   [as_connection(c) for c in p.connections], pressure, p.name)
    slug = ''.join(ch if ch.isalnum() else '-' for ch in p.name.lower()).strip('-') or 'network'
    return PlainTextResponse(text, headers={'Content-Disposition': f'attachment; filename="{slug}.inp"'})


@app.post('/projects/{project_id}/reset')
async def reset_project(project_id: str, payload: ResetRequest | None = None, db: Session = Depends(db_session),
                        origin: dict = Depends(client_origin)):
    """Replace the whole network in one transaction, so an interrupted reset cannot leave it half built."""
    payload = payload or ResetRequest()
    p = get_project_or_404(db, project_id)
    db.query(models.Simulation).filter_by(project_id=project_id).delete()
    db.query(models.SimulationEvent).filter_by(project_id=project_id).delete()
    db.query(models.Connection).filter_by(project_id=project_id).delete()
    db.query(models.ProjectComponent).filter_by(project_id=project_id).delete()
    for component in payload.components:
        c = models.ProjectComponent(project_id=project_id, **component.model_dump(exclude={'id'}), revision=1, origin=origin)
        if component.id:
            c.id = component.id
        db.add(c)
    for connection in payload.connections:
        c = models.Connection(project_id=project_id, **connection.model_dump(exclude={'id'}))
        if connection.id:
            c.id = connection.id
        db.add(c)
    p.source_pressure = payload.source_pressure
    db.flush()
    db.refresh(p)
    project = as_project(p)
    message = commit_and_publish(db, p, 'project_reset', project, origin)
    project['seq'] = message['seq']
    return project


@app.get('/projects/{project_id}/diagnostics')
def diagnostics(project_id: str, db: Session = Depends(db_session)):
    sim = db.query(models.Simulation).filter_by(project_id=project_id).order_by(models.Simulation.id.desc()).first()
    if not sim:
        return {'root_cause': None, 'secondary_effects': [], 'message': 'No simulation results yet.',
                'recommendation': 'Run a simulation to evaluate the network.'}
    return sim.result['diagnostic']


@app.post('/assets')
def add_asset(payload: AssetCreate, db: Session = Depends(db_session)):
    asset = models.Asset(name=payload.name, category=payload.category, model=payload.model, metadata_json=payload.metadata)
    db.add(asset)
    db.commit()
    db.refresh(asset)
    return {'id': asset.id, 'name': asset.name, 'category': asset.category, 'model': asset.model, 'metadata': asset.metadata_json}


@app.get('/assets')
def list_assets(db: Session = Depends(db_session)):
    return [{'id': a.id, 'name': a.name, 'category': a.category, 'model': a.model, 'metadata': a.metadata_json}
            for a in db.query(models.Asset).all()]


@app.get('/assets/{asset_id}')
def get_asset(asset_id: str, db: Session = Depends(db_session)):
    a = db.get(models.Asset, asset_id)
    if not a:
        raise HTTPException(404, 'Asset not found')
    return {'id': a.id, 'name': a.name, 'category': a.category, 'model': a.model, 'metadata': a.metadata_json}


# Client events relayed to peers without being stored (presence, cursors).
RELAYED_TYPES = frozenset({'presence', 'presence_leave'})


@app.websocket('/ws/projects/{project_id}')
async def project_events(socket: WebSocket, project_id: str, since: int | None = None, token: str | None = None):
    """Subscribe to a project. With ?since=N the socket first replays every event
    after N (N=0 replays all), then sends {type: replay_complete, seq}, then goes
    live. Without since it goes live from the current seq."""
    if TOKEN and token != TOKEN:
        await socket.close(code=4401)
        return
    await socket.accept()
    subscriber = Subscriber(socket, last_seq=max(0, since or 0))
    # Register before reading the log: anything committed after the read is
    # then already queued, and the sender drops duplicates by seq.
    hub.add(project_id, subscriber)
    db = SessionLocal()
    try:
        replay = [envelope(e) for e in events_since(db, project_id, subscriber.last_seq)] if since is not None else []
        if since is None:
            project = db.get(models.Project, project_id)
            subscriber.last_seq = (project.seq or 0) if project else 0
    finally:
        db.close()
    subscriber.task = asyncio.create_task(subscriber.run(replay))
    try:
        while True:
            raw = await socket.receive_text()
            try:
                event = EventEnvelope.model_validate_json(raw)
            except Exception:
                subscriber.offer({'version': 2, 'type': 'error', 'project_id': project_id,
                                  'payload': {'message': 'Invalid event envelope'}})
                continue
            if event.project_id != project_id or event.type not in RELAYED_TYPES:
                continue
            hub.publish(project_id, {'version': 2, 'type': event.type, 'project_id': project_id,
                                     'seq': None, 'payload': event.payload})
    except WebSocketDisconnect:
        pass
    finally:
        hub.remove(project_id, subscriber)
