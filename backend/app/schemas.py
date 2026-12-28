from pydantic import BaseModel, Field, FiniteFloat
from typing import Annotated, Any, Literal

Vec3 = Annotated[list[FiniteFloat], Field(min_length=3, max_length=3)]

class Port(BaseModel):
    id: str
    direction: Literal['input', 'output', 'bidirectional'] = 'bidirectional'
    position: list[float] = [0, 0, 0]
    vector: list[float] = [1, 0, 0]
    diameter: float = 0.25

class ComponentCreate(BaseModel):
    id: str | None = None
    type: str
    name: str
    position: list[float]
    rotation: float = 0
    material: str = 'PVC'
    diameter: float = 0.25
    length: float = 1
    max_pressure: float = 70
    pressure_loss: float = 0
    flow_resistance: float = 1
    open: bool = True
    opening: float = 1
    ports: list[Port] = Field(default_factory=list)
    properties: dict[str, Any] = Field(default_factory=dict)

class ConnectionCreate(BaseModel):
    id: str | None = None
    from_component: str
    from_port: str
    to_component: str
    to_port: str

class ProjectCreate(BaseModel):
    name: str = 'Untitled system'

class ProjectUpdate(BaseModel):
    name: str | None = None
    source_pressure: float | None = None

class ValveUpdate(BaseModel):
    open: bool

class TransformUpdate(BaseModel):
    position: Vec3
    rotation: FiniteFloat = 0
    # three.js XYZ Euler angles in radians. None means yaw only (rotation).
    rotation3: Vec3 | None = None

class SimulationRequest(BaseModel):
    source_pressure: float = Field(40, ge=0, le=300)
    # True refreshes readings without asking other clients to start the simulation view.
    preview: bool = False

class AssetCreate(BaseModel):
    name: str
    category: str
    model: str
    metadata: dict[str, Any] = Field(default_factory=dict)

class EventEnvelope(BaseModel):
    version: int = 1
    type: str
    project_id: str
    payload: dict[str, Any] = Field(default_factory=dict)
