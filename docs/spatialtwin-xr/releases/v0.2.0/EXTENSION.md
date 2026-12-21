# SpatialTwin-XR extension tracker

The SpatialTwin-XR journal article extends the PipeLab conference paper in
[`../pipelab`](../pipelab). PipeLab covers the web twin only; everything
extended-reality (XR) belongs here.
Journals accept an extended conference paper only when it adds substantial new
material and says so plainly. IEEE expects the overlap to be disclosed in the
cover letter and the conference paper to be cited. Check the target journal's
own rule on how much must be new; 30% is a common threshold.

**Target:** IEEE Access. It is broad, open access, takes extended conference
papers, and reviews in weeks rather than months. If you'd rather go for impact
than speed, IEEE Internet of Things Journal suits the telemetry and sync
contributions. Both use the IEEE reference style, so the manuscript moves
between them with a template swap.

The draft is written in IEEEtran journal mode, so it compiles anywhere. At
submission, move it into the venue's template, then cut a `submitted` release.

## What is new relative to the conference paper

| Section | Content | New vs. PipeLab? | Code | Evidence |
| --- | --- | --- | --- | --- |
| IV Synchronization protocol | Event log, replay, revisions, field ownership, broadcast isolation, ordering guarantee | New | Built (`backend/app/events.py`, `main.py`) | 22 pytest + 5 Vitest sync tests; browser e2e. E5′/E6′ re-run **pending** |
| V Hydraulic solver | EPANET via WNTR, heuristic ablation | New | Phase 2 | E8 **pending** |
| VI Telemetry and leak detection | Sensor emulator, residuals, CUSUM, sensitivity localization | New | Phase 3 | E9, E10 **pending** |
| VII XR assembly guide | Unity client (phone AR, HoloLens 2, XREAL), QR registration, server-side assembly rules | New | Phase 4 | Screenshots, registration error **pending** |
| VIII–IX User study | Within-subjects, AR vs drawing | New | Phase 4 | E11 **pending**, needs ethics approval |
| IX-A Baseline results | E1–E4, E7 figures | Reused from conference (cited) | | |
| II Related work | Leak detection, CRDTs, AR assembly | Extended | | |

## Before submission

- [ ] The conference paper is accepted or published. Replace `\tbd{CONF}` in the bibliography with its real reference.
- [ ] Every `\tbd` and `\pending` is gone. `python scripts/docver.py status` shows 0 pending, and a non-draft build or release fails until it does.
- [ ] E5′ and E6′ are re-run on the new protocol with `simulation/bench_sync.py`, and the results added to `simulation/results/`.
- [ ] E8–E11 are run. Every number in the text comes from the generated block (`python simulation/to_pgfplots.py simulation/results docs/spatialtwin-xr/SpatialTwin-XR.tex`).
- [ ] Ethics approval obtained before recruiting anyone for E11; its number is in Section VIII.
- [ ] References added in the journal are checked against the publisher's page: klise2017wntr, perez2011leak, page1954cusum, shapiro2011crdt, tang2003ar, hart1988tlx, brooke1996sus, wilcoxon1945ranking. Add 3–5 recent AR-assembly papers (`\tbd{RW}`).
- [ ] Code and data are archived on Zenodo from a tagged release; the DOI goes in "Data and Code Availability".
- [ ] The manuscript is moved into the venue template; the cover letter states the overlap with the conference paper and lists the new sections above.
- [ ] Release it: `python scripts/docver.py release spatialtwin-xr 1.0.0 --status submitted --pdf <file> -m "Submitted to <journal>"`.
