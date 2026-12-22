# PipeLab

PipeLab is a browser-based simulation of fluid networks and a multi-client digital twin. It is described in the papers under [`docs/`](docs/PUBLICATIONS.md). The scene renderer is kept separate from the domain model and the hydraulic graph, so other clients, such as the Unity XR client in [`unity/`](unity/PipeLabXR/README.md), share the same project state.

- **Join.** Pick a colour and a name. That pair is your client *origin*; it travels with every edit and presence event.
- **Steps 1–4.** Build, Simulate, Diagnose and Repair.
- **Parts library.** Pipes, elbows, tees, ball and check valves, taps, tanks, flow meters, pressure gauges and end caps, each with its rated psi.
- **Fluids.** The source tank sets what the network carries: fresh, hard, salt or waste water; crude oil, diesel, petrol or kerosene; natural gas or LPG. Liquids are solved with EPANET 2.2; fuel gas with a compressible (isothermal) solver. Materials not rated for the fluid, such as PVC for fuel gas, are refused.
- **Results views.** Colour the network by pressure, velocity, flow or headloss, or watch the fluid move; hover a part for its values.
- **Parts list.** The bill of materials with total pipe run, printable or as CSV, and the event log with each event's origin.
- **Undo and redo.** Reverse your own edits only; a peer's later change raises a conflict instead of being overwritten.
- **Export.** `GET /projects/{id}/export.inp` writes the network as an EPANET input file.
- **Status.** What this version does and what is still partial or planned, with the paper's measured results.

Component and joint events are applied in place. Earlier, every event re-fetched the whole project: the paper's E4 measured 6.3 ms median with in-place updates against 132.8 ms with re-fetching, at 50 clients.

## Repository layout

| Path | Contents |
| --- | --- |
| `src/` | React Three Fiber front end (domain, scene, state, services, ui) |
| `backend/` | FastAPI service, persistence, simulator, WebSocket events |
| `unity/PipeLabXR/` | Unity 2022.3 client for phones (AR), HoloLens 2 and XREAL One Pro, in sync with the web ([README](unity/PipeLabXR/README.md)) |
| `shared/` | Files every client reads: the parts and fluids catalogue, the port-position fixture, the OpenAPI contract, the printed marker |
| `simulation/` | Benchmark harness and results for experiments E1–E7 ([README](simulation/README.md)) |
| `docs/` | Four versioned papers: PipeLab (IEEE conference), SpatialTwin-XR (IEEE Access), leak detection (Elsevier), book chapter (Springer). See [docs/README.md](docs/README.md) and [PUBLICATIONS.md](docs/PUBLICATIONS.md) |

## Architecture

- `src/domain` contains component definitions, explicit ports, graph traversal and a deterministic pressure/flow simulation. It has no Three.js dependency.
- `src/scene` renders domain entities with React Three Fiber. The scene is a view of component IDs and connections, not the simulation source of truth.
- `src/state` holds scene, selection, inventory and simulation state in a Zustand store. On startup it hydrates or seeds a project through FastAPI, persists mutations, and requests every simulation result from the API. The browser does not author pressure or failure outcomes.
- `backend/app` provides FastAPI schemas, SQLAlchemy domain persistence, simulation service and a versioned project WebSocket event channel. PostgreSQL is the configured persistent store; SQLite is a development fallback when running the API directly.
- `docker-compose.yml` runs PostgreSQL, Redis and the API. Redis is provisioned for future pub/sub fanout; single-process WebSocket broadcast is currently used.

## Run locally

Requirements: Node.js 20+, Python 3.12+ (for direct API run), Docker Compose (optional, for services).

```bash
npm install
npm run dev
```

Open the Vite URL shown in the terminal. The frontend runs independently at `http://localhost:5173`.

Start backend and infrastructure:

```bash
docker compose up --build
```

API docs are at `http://localhost:8000/docs`; health is `GET /health`. PostgreSQL is exposed on host port `5433` to avoid conflicting with an existing local PostgreSQL service. To run only the backend without Docker, use Python 3.12, create a virtual environment, install `backend/requirements.txt`, then from `backend/` run `uvicorn app.main:app --reload` (uses local SQLite by default).

## First vertical slice

The initial graph has a pressure tank, PVC pipe, ball valve and outlet tap joined through named ports. Select inventory to enter placement mode; click the viewport grid to place. Grid placement snaps to half-unit increments and snaps near the current run. Q/E or R rotates in quarter turns, Escape cancels, Delete removes a selected part, and arrow keys nudge selection. Select the valve to toggle it. Change source PSI and press **Simulate**. Diagnostics name the first overloaded component as root cause and list downstream taps separately. Replace component opens placement for that part type.

Current milestone uses a simplified deterministic pressure loss per component and flow resistance. It is not CFD, water hammer, or a validated engineering design tool. Replace `backend/app/simulation.py` behind the existing graph boundary to introduce a calibrated solver. `src/domain/simulation.ts` remains a pure reference implementation for unit-level domain work; the running editor uses the API response.

## API and event architecture

Projects persist components, port definitions, connections, pressure inputs, simulation results and an ordered event log. The full contract is [`shared/openapi.json`](shared/openapi.json); CI fails if it falls out of date (`python scripts/export_openapi.py`).

**One authoritative state, in order.** Every change is stored together with the next per-project sequence number in the same transaction, then broadcast as envelope v2: `{version: 2, type, project_id, seq, origin, ts, payload}`. `GET /projects/{id}` returns the `seq` the snapshot reflects. A client subscribes with `/ws/projects/{id}?since=<seq>`, receives every event it missed, then `replay_complete`, then live events. The web client reconnects with backoff and replays the gap, so no change is lost while a socket is down.

**No silent overwrites.** Each part has a `revision` (also sent as `ETag`). Send `If-Match: <revision>` with `PUT` or `PATCH /projects/{id}/components/{cid}`; a write from an older copy gets **412** with the current part. The web app then asks the user to keep the other version or save theirs over it. `PATCH` changes only the fields given and merges `properties`.

**Field ownership.** Requests identify themselves with `X-Client-Id`, `X-Client-Kind` (`web`, `unity`, `sensor`, `script`) and `X-Client-Name`; every part and event records that origin. Telemetry fields (`measured_pressure`, `measured_flow`, `pulse_count`, `quality`, `measured_at`, `sensor_seq`) may only be written by a `sensor`, and a sensor may write nothing else (**403**). A user's full-row `PUT` keeps the stored readings.

**Broadcast isolation.** Each socket has its own bounded queue and sender; a write never waits on a socket, and a socket that stalls or dies is dropped without failing the write. A dropped client replays from its last `seq`. Over the socket, clients may only relay presence events, which are not stored.

**Access.** `PIPELAB_TOKEN` requires `Authorization: Bearer <token>` on REST and `?token=` on the socket; `PIPELAB_CORS_ORIGINS` limits browser origins. Both are open when unset, for local development.

## Adding a component

Add a typed `ComponentType`, a catalog `ComponentDefinition` containing ports and engineering properties, and a renderer branch in `NetworkScene`. Add defaults in the domain/store layer and a backend definition record as needed. Ports carry local position, direction and diameter. Connections refer to component and port IDs; visual proximity alone does not define hydraulic connectivity.

## Custom assets

The asset metadata API stores a model reference separately from component simulation definitions. The prototype does not yet accept binary uploads or render imported assets. A production importer should validate GLB/glTF (preferred) and OBJ files, store them in object storage, and require users to define ports, pressure rating, resistance, material and dimensions before an asset can participate in simulation. Model metadata does not implicitly make geometry simulation-ready.

## Phones, HoloLens 2 and XREAL

`unity/PipeLabXR` is the Unity 2022.3 client. It joins the same project through the same API and event stream as the browser (origin kind `unity`). It mirrors every change in order and makes revision-checked edits. While a device is connected, the web's sync chip names it (for example "Synced · HoloLens 2").

In the web editor, **On device** gives the join QR code and a printable sheet. The code holds an ordinary link to the service, `http://<this computer's Wi-Fi address>:8000/join?project=<id>`, which the service works out itself (`GET /network`). The page at that link opens the app.

- phones and XREAL anchor the model on the printed marker;
- HoloLens 2 joins and anchors on the QR code itself.

Setup per device is in [unity/PipeLabXR/README.md](unity/PipeLabXR/README.md). Start the service with `--host 0.0.0.0` so devices on the Wi-Fi can reach it; the dialog warns when they can't. Under Docker the service can't see the host's address, so set it: `PIPELAB_PUBLIC_URL=http://192.168.1.20:8000 docker compose up`.
