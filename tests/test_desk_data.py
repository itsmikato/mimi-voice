"""Fast check of what the published desk loads: data.json and every mix it can ask for.
No model, no third-party packages (runs in CI and in the pre-push hook).

Run:  python3 tests/test_desk_data.py
"""
import json, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FAILS = []


def check(ok, msg):
    if not ok:
        FAILS.append(msg)


def main():
    data = json.loads((ROOT / "data.json").read_text())
    L, CB, FR = data["layers"], data["codebook"], data["frameRate"]
    check(L == 32, f"layers is {L}, expected 32")
    check(CB == 2048, f"codebook is {CB}, expected 2048")
    check(FR == 12.5, f"frameRate is {FR}, expected 12.5")
    check(len(data["sources"]) >= 1, "no sources")

    # every key the page can request: orig, p1..p32 (fader), n2..n32 (no meaning layer), s1..s32 (solo)
    keys = ["orig"] + [f"p{n}" for n in range(1, L + 1)] + [f"n{n}" for n in range(2, L + 1)] + [f"s{k}" for k in range(1, L + 1)]
    for s in data["sources"]:
        sid, codes = s["id"], s["codes"]
        check(len(codes) == L, f"{sid}: {len(codes)} token rows, expected {L}")
        frames = {len(row) for row in codes}
        check(len(frames) == 1, f"{sid}: token rows have different lengths {sorted(frames)}")
        n = frames.pop() if frames else 0
        expected = s["duration"] * FR
        check(abs(n - expected) <= 1, f"{sid}: {n} frames for {s['duration']:.2f} s, expected about {expected:.0f}")
        bad = sum(1 for row in codes for t in row if not (isinstance(t, int) and 0 <= t < CB))
        check(bad == 0, f"{sid}: {bad} tokens outside 0..{CB - 1}")
        tones = s.get("tones")
        check(tones is not None and len(tones) == L and all(len(r) == n for r in tones), f"{sid}: tones don't match the tokens' shape")
        if tones:
            check(all(0 <= v <= 1 for r in tones for v in r), f"{sid}: tones outside 0..1")
        dist = s.get("distance", [])
        check(len(dist) == L, f"{sid}: {len(dist)} quality values, expected {L}")
        if len(dist) == L:
            # the whole point of the fader: 32 layers sound clearly closer to the original than 1
            check(dist[-1] < dist[0], f"{sid}: distance with 32 layers ({dist[-1]}) not below 1 layer ({dist[0]})")
        missing = [k for k in keys if not (ROOT / "mixes" / sid / f"{k}.m4a").is_file()]
        check(not missing, f"{sid}: missing mixes {missing[:5]}{' …' if len(missing) > 5 else ''}")

    for m in FAILS:
        print("FAIL", m)
    print(f"desk data: {len(data['sources'])} sources, {len(keys)} mixes each, {len(FAILS)} failures")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
