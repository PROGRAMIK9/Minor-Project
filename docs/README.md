# Docs

Papers, journal articles and reports are each tracked as a **versioned
document**: a folder under `docs/` with its own version history.

| Folder | Document |
| --- | --- |
| `pipelab/` | **Toward a Digital Twin of Plumbing Assemblies: Consistent Multi-Client Web3D Editing with an EPANET-Backed Solver**. IEEE conference (`PipeLab.tex`) |
| `spatialtwin-xr/` | **SpatialTwin-XR: One Consistent Digital Twin of Fluid Assemblies Across Web, Sensor, and Extended-Reality Clients**. IEEE Access (`SpatialTwin-XR.tex`) |
| `leak-detection/` | **Residual-Based Leak Detection on a Low-Cost Digital Twin of Plumbing Assemblies with Emulated IoT Sensors**. Elsevier, *Internet of Things* (`LeakDetection.tex`) |
| `book-chapter/` | **Digital Twins of Plumbing Assemblies Across Web, IoT, and Extended Reality: Design Principles and Lessons from PipeLab**. Springer edited volume (`BookChapter.tex`) |

[`PUBLICATIONS.md`](PUBLICATIONS.md) says which document owns which result, so nothing is published twice. It also gives the order of submission and each venue's checklist.

Before the split these were `paper/` and `journal/`. Their earlier versions keep the tags `paper/v*` and `journal/v*`.

Run `python scripts/docver.py status` to see every tracked document, its
current version, its status and whether that version has a tag.

### Placeholders

Write a result you don't have yet as `\tbd{E8}{what goes here}` (inline) or
`\pending{E8}{what goes here}` (a boxed paragraph). Both print in red in a draft.
For any other status they stop the build, and `docver.py release` refuses
the release, so a submitted PDF can't contain one. `docver.py status` shows
how many remain.

## Versioning

Each document folder holds:

| File | Purpose |
| --- | --- |
| `doc.json` | Title, main file and venue |
| `VERSION` | Current version, `MAJOR.MINOR.PATCH` |
| `CHANGELOG.md` | What changed in each version, newest first |
| `version.tex` | Generated stamp (`\docversion`, `\docdate`, `\docstatus`, `\doccommit`) |
| `releases/vX.Y.Z/` | Frozen sources, plus the PDF when one is attached |

**Numbering**
- `0.x.y`: drafts.
- `1.0.0`: first submission.
- Next major version: the revision after reviews, then the camera-ready version.
- Minor: new content or results.
- Patch: wording, typo or layout fixes only.

**Status** (printed in the changelog): `draft`, `submitted`, `under-review`, `revision`, `accepted`, `camera-ready`, `final`.

**Draft stamp.** A draft PDF prints *"Draft vX.Y.Z, date (commit)"* as a title footnote, so you can always tell which version a printout or reviewer copy came from. Builds with any other status print nothing, so submissions keep the venue's format.

### Everyday use

```bash
# Cut a new draft version after a round of edits (commit your edits first)
python scripts/docver.py release pipelab minor -m "Redraw Fig. 1 as tier lanes; add update-path sequence figure"

# Submitting: export the PDF from Overleaf and keep it with the version
python scripts/docver.py release pipelab 1.0.0 --status submitted \
    --pdf ~/Downloads/PipeLab.pdf -m "Submitted to <venue>"

# Start tracking a journal article or a report (any file type: .tex, .docx, .pptx)
python scripts/docver.py new <name> --title "<paper title>" --main <file>.tex --venue "<journal>"
python scripts/docver.py new report-phase3 --title "Minor project phase 3 report" --main report.docx --venue "RVCE review"
```

`release` updates `VERSION` and `version.tex`, snapshots the sources into
`releases/`, prepends a changelog entry, then commits and creates an annotated
git tag such as `pipelab/v0.5.0`. It never pushes: run `git push origin <tag>`
when you want the version shared. Pass `--no-git` to write the files only.

Don't edit the block between the `GENERATED DATA` markers in a paper by hand.
Regenerate it from [`simulation/`](../simulation) with `to_pgfplots.py`.
