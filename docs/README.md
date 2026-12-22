# Docs

## `paper/`

*SpatialTwin-IoT: A Bidirectional Web3D Digital-Twin Framework for Smart Fluid
Systems and Interactive Industrial Assemblies* by Gopal Krishna J S, M Aaryamann
Prabhu and Dr. Andhe Dharani (Dept. of MCA, RV College of Engineering).

| File | What it is |
| --- | --- |
| `Minor_Project.tex` | Paper source. IEEEtran, one file, Overleaf-ready (pdfLaTeX). TikZ/pgfplots draws every figure. |
| `Minor_Project.pdf` | Compiled paper. **It is older than the `.tex` (1 Nov vs 6 Nov), so rebuild it before you submit.** |
| `figures/storyboard.{png,svg}` | Storyboard of the editor workflow. |
| `archive/` | Earlier drafts, dated. |

Don't edit the block between the `GENERATED DATA` markers in the `.tex` by
hand. Regenerate it from [`simulation/`](../simulation) with `to_pgfplots.py`.

Put project reports, review slides and other submissions in this folder, next
to `paper/`.
