"""E7a: size of the production bundle that `npm run build` writes to dist/.

Usage: python bench_bundle.py <dist-dir> <results-dir>
"""
import csv
import gzip
import sys
from pathlib import Path

dist, results = Path(sys.argv[1]), Path(sys.argv[2])
rows = []
for path in sorted(p for p in dist.rglob('*') if p.is_file() and p.suffix != '.map'):
    data = path.read_bytes()
    rows.append([path.relative_to(dist).as_posix(), len(data), len(gzip.compress(data, compresslevel=9))])
if not rows:
    raise SystemExit(f'no build output in {dist}; run npm run build first')
with open(results / 'e7_bundle.csv', 'w', newline='') as handle:
    writer = csv.writer(handle)
    writer.writerow(['file', 'bytes', 'gzip_bytes'])
    writer.writerows(rows)
print(f'{len(rows)} files, {sum(r[1] for r in rows)} bytes, {sum(r[2] for r in rows)} gzip bytes')
