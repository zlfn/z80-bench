#!/usr/bin/env python3
"""Mark uc80's results in runs made before LTO was measured apart as LTO ones.

Until then bench.py always had uc80 compile the whole program at once, which is
what "lto" means for it now. Its C feature probes, and the CPUs it does not
support, keep no mark. Run once on the data branch, in January 2027:

    tools/migrate-lto.py runs
"""

import json
import sys
from pathlib import Path


def main():
    changed = 0
    for f in sorted(Path(sys.argv[1]).glob("*.json")):
        run = json.loads(f.read_text())
        about = run["compilers"].get("uc80")
        if about is None or "lto" in about:
            continue
        about["lto"] = True
        for r in run["results"]:
            if r["compiler"] == "uc80" and r["status"] != "unsupported" and not r["bench"].startswith("cstd-"):
                r["lto"] = True
        f.write_text(json.dumps(run, separators=(",", ":")) + "\n")
        changed += 1
    print(f"marked {changed} runs")


if __name__ == "__main__":
    main()
