# Publication plan

Four documents come from this project. Each new result appears in exactly one
of them, and the others cite it. Publishing the same results, text or figures
twice is duplicate publication: journals retract for it, and it counts against
all authors. Before moving material from one document to another, check this
table.

| Document | Venue (target) | Owns | Cites |
| --- | --- | --- | --- |
| [`pipelab/`](pipelab) **Toward a Digital Twin of Plumbing Assemblies: Consistent Multi-Client Web3D Editing with an EPANET-Backed Solver** | IEEE conference | Web3D twin, first-version measurements (E1–E7), sync protocol and its re-run (E5′, E6′), EPANET-backed solver (E8) | none of ours |
| [`spatialtwin-xr/`](spatialtwin-xr) **SpatialTwin-XR: One Consistent Digital Twin of Fluid Assemblies Across Web, Sensor, and Extended-Reality Clients** | IEEE Access | XR clients (phone AR, HoloLens 2, XREAL), registration, server-side assembly checks, user study (X1–X4) | PipeLab |
| [`leak-detection/`](leak-detection) **Residual-Based Leak Detection on a Low-Cost Digital Twin of Plumbing Assemblies with Emulated IoT Sensors** | Elsevier, *Internet of Things* | Sensor emulator, telemetry path, CUSUM detection, sensitivity localization (L1–L4) | PipeLab, SpatialTwin-XR |
| [`book-chapter/`](book-chapter) **Digital Twins of Plumbing Assemblies Across Web, IoT, and Extended Reality: Design Principles and Lessons from PipeLab** | Springer edited volume | Reference architecture, six design principles, evaluation checklist, open challenges; written fresh, reuses no figures | all three |

**Scope rules**
- The project emulates its sensors. No paper names or claims a specific microcontroller.
- Our own papers are cited as references. Until one is published, its entry holds a `\tbd` that blocks a non-draft build.

**Order of submission**
1. The PipeLab paper goes first; the others cite it.
2. The SpatialTwin-XR and leak-detection articles can go in parallel once PipeLab is submitted, because they share no results. Cite PipeLab as "submitted" until it is accepted.
3. The book chapter goes once at least one paper is accepted. A chapter that only synthesizes reads better with published work behind it.

## Venue checklists

**IEEE (PipeLab, SpatialTwin-XR)**
- IEEEtran, with the conference or Access template at submission.
- The cover letter for SpatialTwin-XR states its relation to the PipeLab paper.

**Elsevier (leak detection)**
- `elsarticle`: `[preprint,12pt]` for submission, `[final,5p,times,twocolumn]` to check the length.
- Highlights: 3–5 bullets, at most 85 characters each. They are in the source.
- Required sections are in the source:
  - CRediT authorship statement: fill it in.
  - Competing interests.
  - Data availability.
  - Generative-AI declaration: Elsevier requires it whenever such tools helped write the paper; delete the section otherwise.
- References: Elsevier's "Your Paper Your Way" accepts any consistent style at first submission. Convert to the journal's style at revision.

**Springer book chapter**
- Move the chapter into Springer's `svmult` chapter template when the editors send it.
- Check the volume's page limit and whether it wants an abstract and keywords. Both are in the draft.
