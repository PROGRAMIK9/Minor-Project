# SpatialTwin-XR tracker

This paper is about XR clients on the shared twin, and nothing else. The
synchronization protocol and the EPANET solver belong to the PipeLab
conference paper ([`../pipelab`](../pipelab)), and leak detection belongs to
the Elsevier article ([`../leak-detection`](../leak-detection)). This paper
cites both and does not repeat their text, figures or results. See
[`../PUBLICATIONS.md`](../PUBLICATIONS.md) for which paper owns what.

**Target:** IEEE Access. IEEE Transactions on Visualization and Computer
Graphics is the stretch option, as is the journal track of IEEE ISMAR.

## Contributions (new in this paper)

| Section | Content | Code | Evidence |
| --- | --- | --- | --- |
| V Consistency for XR clients | Replay over roaming links, `unity` origin, conflicts in the headset, device-local registration | Service built; Unity client Phase 4 | X2 **pending** |
| VI Cross-device client | Unity core + phone/HoloLens 2/XREAL layers; shared catalogue and port fixture | Phase 4 (fixture built) | X1 **pending** |
| VII Assembly guidance | Plan from the graph; server-side step checks; `error_prevented` events | Phase 4 | X3 **pending** |
| VIII–IX User study | Within-subjects, XR guide vs. paper drawing | Phase 4 | X4 **pending**, needs ethics approval |

## Before submission

- [ ] The PipeLab paper is accepted or published. Replace `\tbd{CONF}` in the `pipelab2026conf` reference with its real details.
- [ ] Every `\tbd` and `\pending` is gone (`python scripts/docver.py status` shows 0).
- [ ] X1–X4 are run, and their numbers come from `simulation/results` through the generated block.
- [ ] Ethics approval obtained before recruiting anyone for X4.
- [ ] 3–5 recent AR-assembly references added (`\tbd{RW}`); every reference checked against the publisher's page.
- [ ] Code, the Unity client and the study materials archived on Zenodo; DOI in "Data and Code Availability".
- [ ] The manuscript moved into the venue template; the cover letter states its relation to the PipeLab paper.
- [ ] `python scripts/docver.py release spatialtwin-xr 1.0.0 --status submitted --pdf <file> -m "Submitted to <journal>"`.
