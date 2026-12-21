# Simulation and benchmark harness

The scripts behind every number in the PipeLab and SpatialTwin-XR papers
([`docs/pipelab`](../docs/pipelab) and [`docs/spatialtwin-xr`](../docs/spatialtwin-xr)). Each experiment writes CSV files to a results
folder. `to_pgfplots.py` then copies those values into the generated data block
of the paper, so the text and figures cannot drift from the data.

| Exp. | What it measures | Script | Output |
| --- | --- | --- | --- |
| E1 | Pressure/flow profile, 0–300 psi sweep, warning and failure onset, closed valve | `bench_simulator.py` | `e1_*.csv` |
| E2 | Simulator runtime on series chains of 5–2,000 parts | `bench_simulator.py` | `e2_scaling.csv`, `e2_fit.csv` |
| E3 | Simulation request round trip (1,000 requests) | `bench_sync.py … e3` | `e3_simulate_rtt.csv` |
| E4 | Edit-to-peer latency for 1–50 subscribers | `bench_sync.py … e4` | `e4_fanout.csv` |
| E5 | Lost updates from stale snapshots; events missed while disconnected | `bench_sync.py … e5` | `e5_*.csv` |
| E6 | Writes during heavy socket churn | `bench_sync.py … e6` | `e6_churn.csv` |
| E7 | Production bundle size; frame rate in Chromium for 5–200 parts | `bench_bundle.py`, `bench_render.py` | `e7_*.csv` |

`seed_network.py` holds the seed network and chain generators that the
benchmarks share.

## Running

```bash
# E1, E2: runs the backend simulator in-process (no server needed)
python simulation/bench_simulator.py backend simulation/results

# E3–E6: needs the API running (Compose stack, or uvicorn) — pip install httpx websockets
docker compose -p pipelab-bench -f docker-compose.yml -f simulation/compose.bench.yml up -d --no-build
python simulation/bench_sync.py simulation/results e3 e4 e5 e6

# E7: build first, then serve dist/ and run Chromium
npm run build
python simulation/bench_bundle.py dist simulation/results
python simulation/bench_render.py simulation/results

# Write the numbers into the paper
python simulation/to_pgfplots.py simulation/results docs/pipelab/PipeLab.tex
python simulation/to_pgfplots.py simulation/results docs/spatialtwin-xr/SpatialTwin-XR.tex
```

## Note on `results/`

The CSVs here are the ones published in the paper. They were measured on the
`Kr1szz/Minor-Project` fork, whose simulator uses a different loss model from
this branch. Re-running E1 on this branch gives different values: for example,
at 40 psi the tap reads 38 psi here and 35 psi in the paper. Write fresh runs to
a separate folder until the two simulators agree, so the published data stays
intact.
