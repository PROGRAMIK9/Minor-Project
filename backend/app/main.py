import json
from fastapi import Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session
from .database import Base, SessionLocal, engine
from . import models
from .schemas import AssetCreate, ComponentCreate, EventEnvelope, ProjectCreate, ProjectUpdate, SimulationRequest, TransformUpdate, ValveUpdate
from .simulation import run_simulation
from .tank_ports import migrate_tank_ports, normalize_tank_ports

Base.metadata.create_all(bind=engine)
with SessionLocal() as startup_db: migrate_tank_ports(startup_db)
app = FastAPI(title='PipeLab Digital Twin API', version='0.1.0')
app.add_middleware(CORSMiddleware, allow_origins=['*'], allow_methods=['*'], allow_headers=['*'])
connections: dict[str, set[WebSocket]] = {}

def db_session():
    db = SessionLocal()
    try: yield db
    finally: db.close()

def as_component(c):
    properties=c.properties or {}
    return {'id':c.id,'type':c.type,'name':c.name,'position':c.position,'rotation':c.rotation,'rotation3':properties.get('rotation3'),'material':c.material,'diameter':c.diameter,'length':c.length,'max_pressure':c.max_pressure,'pressure_loss':c.pressure_loss,'flow_resistance':c.flow_resistance,'open':c.open,'opening':c.opening,'ports':c.ports,'properties':properties,'fluid':properties.get('fluid','Fresh water'),'ageDays':properties.get('ageDays',0),'burst':bool(properties.get('burst')),'pressure':0,'flow':0,'status':'normal'}
def as_project(p):
    return {'id':p.id,'name':p.name,'source_pressure':p.source_pressure,'components':[as_component(c) for c in p.components],'connections':[{'id':c.id,'from_component':c.from_component,'from_port':c.from_port,'to_component':c.to_component,'to_port':c.to_port} for c in p.connections]}
async def publish(project_id: str, event: dict):
    stale=[]
    for socket in list(connections.get(project_id,())):
        try: await socket.send_json(event)
        except Exception: stale.append(socket)
    for socket in stale: connections[project_id].discard(socket)

@app.get('/health')
def health(): return {'status':'ok','api_version':1}

@app.post('/projects')
def create_project(payload: ProjectCreate, db: Session=Depends(db_session)):
    project=models.Project(name=payload.name); db.add(project); db.commit(); db.refresh(project); return as_project(project)

@app.get('/projects')
def list_projects(db: Session=Depends(db_session)): return [{'id':p.id,'name':p.name,'source_pressure':p.source_pressure} for p in db.query(models.Project).all()]

@app.get('/projects/{project_id}')
def get_project(project_id: str, db: Session=Depends(db_session)):
    p=db.get(models.Project,project_id)
    if not p: raise HTTPException(404,'Project not found')
    return as_project(p)

@app.put('/projects/{project_id}')
async def update_project(project_id: str, payload: ProjectUpdate, db: Session=Depends(db_session)):
    p=db.get(models.Project,project_id)
    if not p: raise HTTPException(404,'Project not found')
    if payload.name is not None: p.name=payload.name
    if payload.source_pressure is not None: p.source_pressure=payload.source_pressure
    db.commit(); db.refresh(p)
    await publish(project_id, {'version':1,'type':'project_updated','project_id':project_id,'payload':{'id':p.id,'name':p.name,'source_pressure':p.source_pressure}})
    return as_project(p)

@app.post('/projects/{project_id}/components')
async def add_component(project_id: str, payload: ComponentCreate, db: Session=Depends(db_session)):
    if not db.get(models.Project,project_id): raise HTTPException(404,'Project not found')
    # Seeding is retried on startup and after reset. Fixed starter IDs must be
    # safe to submit more than once, otherwise concurrent startup calls produce
    # a primary-key violation and leave the browser reporting a misleading CORS error.
    c = db.get(models.ProjectComponent, payload.id) if payload.id else None
    if c and c.project_id != project_id:
        raise HTTPException(409, 'Component ID already belongs to another project')
    values = payload.model_dump(exclude={'id'})
    if payload.type == 'tank': values['ports'] = normalize_tank_ports(values['ports'])
    if c:
        for key, value in values.items():
            setattr(c, key, value)
    else:
        c=models.ProjectComponent(project_id=project_id, **values)
        if payload.id: c.id=payload.id
    db.add(c); db.commit(); db.refresh(c); await publish(project_id, {'version':1,'type':'component_added','project_id':project_id,'payload':as_component(c)}); return as_component(c)

@app.put('/projects/{project_id}/components/{component_id}')
async def update_component(project_id: str, component_id: str, payload: ComponentCreate, db: Session=Depends(db_session)):
    c=db.query(models.ProjectComponent).filter_by(project_id=project_id,id=component_id).first()
    if not c: raise HTTPException(404,'Component not found')
    values = payload.model_dump(exclude={'id'})
    if payload.type == 'tank': values['ports'] = normalize_tank_ports(values['ports'])
    for key,value in values.items(): setattr(c,key,value)
    db.commit(); await publish(project_id, {'version':1,'type':'component_updated','project_id':project_id,'payload':as_component(c)}); return as_component(c)

@app.patch('/projects/{project_id}/components/{component_id}/transform')
async def update_transform(project_id: str, component_id: str, payload: TransformUpdate, db: Session=Depends(db_session)):
    c=db.query(models.ProjectComponent).filter_by(project_id=project_id,id=component_id).first()
    if not c: raise HTTPException(404,'Component not found')
    c.position=payload.position
    c.rotation=payload.rotation
    # Clients prefer rotation3 when it exists, so always keep it in step with rotation.
    c.properties={**(c.properties or {}),'rotation3':payload.rotation3 or [0,payload.rotation,0]}
    db.commit(); db.refresh(c)
    component=as_component(c)
    await publish(project_id, {'version':1,'type':'component_updated','project_id':project_id,'payload':component})
    return component

@app.patch('/projects/{project_id}/components/{component_id}/valve')
async def update_valve(project_id: str, component_id: str, payload: ValveUpdate, db: Session=Depends(db_session)):
    c=db.query(models.ProjectComponent).filter_by(project_id=project_id,id=component_id).first()
    if not c: raise HTTPException(404,'Component not found')
    if c.type not in ('valve','tap'): raise HTTPException(422,'Only valves and taps have an open state')
    c.open=payload.open
    db.commit(); db.refresh(c)
    component=as_component(c)
    await publish(project_id, {'version':1,'type':'component_updated','project_id':project_id,'payload':component})
    return component

@app.delete('/projects/{project_id}/components/{component_id}')
async def delete_component(project_id: str, component_id: str, db: Session=Depends(db_session)):
    c=db.query(models.ProjectComponent).filter_by(project_id=project_id,id=component_id).first()
    if not c: raise HTTPException(404,'Component not found')
    db.query(models.Connection).filter(models.Connection.project_id==project_id).filter((models.Connection.from_component==component_id)|(models.Connection.to_component==component_id)).delete(synchronize_session=False); db.delete(c); db.commit(); await publish(project_id, {'version':1,'type':'component_removed','project_id':project_id,'payload':{'component_id':component_id}}); return {'ok':True}

@app.post('/projects/{project_id}/connections')
async def add_connection(project_id: str, payload: dict, db: Session=Depends(db_session)):
    if not db.get(models.Project,project_id): raise HTTPException(404,'Project not found')
    connection_id = payload.get('id')
    c = db.get(models.Connection, connection_id) if connection_id else None
    if c and c.project_id != project_id:
        raise HTTPException(409, 'Connection ID already belongs to another project')
    values = {key: value for key, value in payload.items() if key != 'id'}
    if c:
        for key, value in values.items(): setattr(c, key, value)
    else:
        c=models.Connection(project_id=project_id, **values)
        if connection_id: c.id=connection_id
    db.add(c); db.commit(); await publish(project_id, {'version':1,'type':'connection_created','project_id':project_id,'payload':{'id':c.id,**values}}); return {'id':c.id,**values}

@app.delete('/projects/{project_id}/connections/{connection_id}')
async def delete_connection(project_id: str, connection_id: str, db: Session=Depends(db_session)):
    c=db.query(models.Connection).filter_by(project_id=project_id,id=connection_id).first()
    if not c: raise HTTPException(404,'Connection not found')
    db.delete(c); db.commit(); await publish(project_id, {'version':1,'type':'connection_removed','project_id':project_id,'payload':{'connection_id':connection_id}}); return {'ok':True}

@app.post('/projects/{project_id}/simulate')
async def simulate_project(project_id: str, payload: SimulationRequest, db: Session=Depends(db_session)):
    p=db.get(models.Project,project_id)
    if not p: raise HTTPException(404,'Project not found')
    result=run_simulation([as_component(c) for c in p.components],[{'from_component':c.from_component,'from_port':c.from_port,'to_component':c.to_component,'to_port':c.to_port} for c in p.connections],payload.source_pressure,may_burst=not payload.preview)
    # A burst part stays burst until it is replaced or the simulation is stopped.
    if not payload.preview:
        burst={c['id'] for c in result['components'] if c['burst']}
        for c in p.components:
            if c.id in burst and not (c.properties or {}).get('burst'): c.properties={**(c.properties or {}),'burst':True}
    sim=models.Simulation(project_id=project_id,source_pressure=payload.source_pressure,result=result); db.add(sim); db.add(models.SimulationEvent(project_id=project_id,event_type='simulation_completed',payload={'pressure':payload.source_pressure,'diagnostic':result['diagnostic'],'leaks':result['leaks']})); db.commit(); await publish(project_id, {'version':1,'type':'simulation_completed','project_id':project_id,'payload':{**result,'source_pressure':payload.source_pressure,'preview':payload.preview}}); return result

def mend_parts(project_id: str):
    """The simulation was stopped: the next run starts with whole parts."""
    db=SessionLocal()
    try:
        for c in db.query(models.ProjectComponent).filter_by(project_id=project_id):
            if (c.properties or {}).get('burst'): c.properties={k:v for k,v in c.properties.items() if k!='burst'}
        db.commit()
    finally: db.close()

@app.post('/projects/{project_id}/reset')
async def reset_project(project_id: str, db: Session=Depends(db_session)):
    p=db.get(models.Project,project_id)
    if not p: raise HTTPException(404,'Project not found')
    db.query(models.Simulation).filter_by(project_id=project_id).delete()
    db.query(models.SimulationEvent).filter_by(project_id=project_id).delete()
    db.query(models.Connection).filter_by(project_id=project_id).delete()
    db.query(models.ProjectComponent).filter_by(project_id=project_id).delete()
    p.source_pressure=40
    db.commit(); db.refresh(p)
    await publish(project_id, {'version':1,'type':'simulation_stopped','project_id':project_id,'payload':{}})
    return as_project(p)

@app.get('/projects/{project_id}/diagnostics')
def diagnostics(project_id: str, db: Session=Depends(db_session)):
    sim=db.query(models.Simulation).filter_by(project_id=project_id).order_by(models.Simulation.id.desc()).first()
    if not sim: return {'root_cause':None,'secondary_effects':[],'message':'No simulation results yet.','recommendation':'Run a simulation to evaluate the network.'}
    return sim.result['diagnostic']

@app.post('/assets')
def add_asset(payload: AssetCreate, db: Session=Depends(db_session)):
    asset=models.Asset(name=payload.name,category=payload.category,model=payload.model,metadata_json=payload.metadata); db.add(asset); db.commit(); db.refresh(asset); return {'id':asset.id,'name':asset.name,'category':asset.category,'model':asset.model,'metadata':asset.metadata_json}
@app.get('/assets')
def list_assets(db: Session=Depends(db_session)): return [{'id':a.id,'name':a.name,'category':a.category,'model':a.model,'metadata':a.metadata_json} for a in db.query(models.Asset).all()]
@app.get('/assets/{asset_id}')
def get_asset(asset_id: str, db: Session=Depends(db_session)):
    a=db.get(models.Asset,asset_id)
    if not a: raise HTTPException(404,'Asset not found')
    return {'id':a.id,'name':a.name,'category':a.category,'model':a.model,'metadata':a.metadata_json}

@app.websocket('/ws/projects/{project_id}')
async def project_events(socket: WebSocket, project_id: str):
    await socket.accept(); connections.setdefault(project_id,set()).add(socket)
    try:
        while True:
            raw=await socket.receive_text()
            try:
                event=EventEnvelope.model_validate_json(raw)
                if event.project_id != project_id: continue
                if event.type == 'simulation_stopped': mend_parts(project_id)
                await publish(project_id,event.model_dump())
            except Exception:
                await socket.send_json({'version':1,'type':'error','project_id':project_id,'payload':{'message':'Invalid event envelope'}})
    except WebSocketDisconnect:
        connections.get(project_id,set()).discard(socket)
