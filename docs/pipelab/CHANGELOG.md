# Changelog · Toward a Digital Twin of Plumbing Assemblies: Consistent Multi-Client Web3D Editing with an EPANET-Backed Solver

Versions: 0.x = drafts · 1.0.0 = first submission · next major = post-review revision / camera-ready.
Each version's sources (and PDF, when one was exported) are frozen in `releases/vX.Y.Z/`.

## v0.6.0 · 2026-12-21 · draft

- New title: Toward a Digital Twin of Plumbing Assemblies: Consistent Multi-Client Web3D Editing with an EPANET-Backed Solver
- Adds the built sync protocol and the EPANET-backed solver
- E5', E6' and E8 are placeholders
- No ESP32 anywhere

## v0.5.0 · 2026-12-21 · draft

- Renamed from docs/paper (tags paper/v*): now the PipeLab paper, the web twin only
- Title: PipeLab: A Multi-Client Web3D Digital Twin for Fluid Networks
- XR removed: AR guide dropped from Fig. 1
- the system is called PipeLab throughout

## v0.4.2 · 2026-12-21 · draft

- Drop the Dr. title from the author line

## v0.4.1 · 2026-12-21 · draft

- Add Saravanan C as co-author

## v0.4.0 · 2026-12-21 · draft

- Fig. 1 redrawn as a full-width three-tier lane diagram with a legend
- Unity AR guide shown as a planned client
- New Fig. 2: update-path sequence diagram, today's full-row PUT (E5) vs. the planned revisioned PATCH (412)
- Draft stamp under the title (version, date, commit)
- First version compiled and checked locally: no errors, overfull boxes or undefined references

## v0.3.0 · 2026-11-06 · draft

- Retitled: "Mixed-Reality" dropped from the title; the AR/MR tier is described as design, not built.
- All figures and quoted numbers generated from `simulation/results/*.csv` (E1–E7) by `simulation/to_pgfplots.py`.
- No PDF was exported for this version. Compile it on Overleaf and attach it with the next release (`--pdf`).

## v0.2.0 · 2026-11-03 · draft

- Expanded draft (about 630 lines of source). Sources only; no PDF was kept.

## v0.1.0 · 2026-11-01 · draft

- First complete draft, with PDF.
