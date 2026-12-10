#!/usr/bin/env python3
"""Relabel the presets of runs made before the four optimization levels.

Each result goes to every new preset of its compiler and CPU whose flags are
the ones it was built with: ez80-clang's old size (-Oz) becomes minsize, fcc's
old speed (-O3) aggressive, and a result whose flags two presets share counts
for both. A result whose flags no preset has any more keeps its label. The C
feature probes keep theirs. Run once on the data branch, in December 2026:

    tools/migrate-presets.py compilers.toml runs
"""

import json
import sys
import tomllib
from pathlib import Path

PRESETS = ("minsize", "size", "speed", "aggressive")


def main():
    new = tomllib.loads(Path(sys.argv[1]).read_text())
    changed = 0
    for f in sorted(Path(sys.argv[2]).glob("*.json")):
        run = json.loads(f.read_text())
        old_flags = {c: v.get("flags", {}) for c, v in run["compilers"].items()}
        if any(set(ps) - {"speed", "size"} for fl in old_flags.values() for ps in fl.values()):
            continue  # already has the new presets

        def presets_for(c, t, p):
            flags = old_flags.get(c, {}).get(t, {}).get(p)
            conf = new.get(c, {}).get(t, {})
            # A CPU the compiler has no flags for is unsupported in every preset.
            if flags is None and not conf:
                return list(PRESETS)
            found = [q for q in PRESETS if flags is not None and conf.get(q) == flags]
            return found or [p]

        results = []
        for r in run["results"]:
            if r["bench"].startswith("cstd-"):
                results.append(r)
                continue
            results += [r | {"preset": q} for q in presets_for(r["compiler"], r["target"], r["preset"])]
        # An unsupported CPU's speed and size both became every preset; one each is enough.
        seen = set()
        run["results"] = []
        for r in results:
            key = (r["compiler"], r["target"], r["preset"], r["bench"])
            if key not in seen:
                seen.add(key)
                run["results"].append(r)
        for c, info in run["compilers"].items():
            for t, presets in info.get("flags", {}).items():
                moved = {}
                for p, fl in presets.items():
                    for q in presets_for(c, t, p):
                        moved[q] = fl
                info["flags"][t] = {q: moved[q] for q in PRESETS if q in moved}
        f.write_text(json.dumps(run, separators=(",", ":")) + "\n")
        changed += 1
    print(f"relabelled {changed} runs")


if __name__ == "__main__":
    main()
