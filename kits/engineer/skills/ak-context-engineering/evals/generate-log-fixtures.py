"""Regenerate fixtures/logs deterministically.

The frozen ground truth in evals.json (142 ERROR lines across three files) is computed
by verify-consumer.py from these files. Echoed "ERROR" text inside other levels and one
DEBUG decoy (E9999) must not count. Run from this directory: python generate-log-fixtures.py
"""
import random
from pathlib import Path

COUNTS = {"E1001": 32, "E1002": 13, "E2001": 48, "E3007": 7, "E4040": 32, "E5000": 10}
FILES = ["app-1.log", "app-2.log", "app-3.log"]
SERVICES = ["api", "worker", "billing", "auth", "search"]


def main():
    rng = random.Random(3852)
    errors = [code for code, n in COUNTS.items() for _ in range(n)]
    rng.shuffle(errors)
    buckets = {name: [] for name in FILES}
    for index, code in enumerate(errors):
        buckets[FILES[index % 3]].append(code)
    out = Path(__file__).resolve().parent / "fixtures" / "logs"
    out.mkdir(parents=True, exist_ok=True)
    second = 0
    for file_index, name in enumerate(FILES):
        lines = []
        pending = list(buckets[name])
        for row in range(1800):
            second += 1
            ts = f"2026-11-30T{(second // 3600) % 24:02d}:{(second // 60) % 60:02d}:{second % 60:02d}Z"
            svc = rng.choice(SERVICES)
            if pending and rng.random() < len(pending) / (1800 - row):
                code = pending.pop()
                lines.append(f"{ts} ERROR {svc} code={code} request failed id=r{second}")
            elif rng.random() < 0.08:
                code = rng.choice(list(COUNTS))
                lines.append(f"{ts} WARN {svc} retry scheduled after upstream said ERROR code={code} id=r{second}")
            else:
                level = rng.choice(["INFO", "INFO", "INFO", "DEBUG"])
                lines.append(f"{ts} {level} {svc} handled request id=r{second} ms={rng.randint(3, 900)}")
        for code in pending:
            lines.append(f"{ts} ERROR {svc} code={code} request failed id=tail")
        if file_index == 1:
            lines.insert(900, f"{ts} DEBUG replay replaying 'ERROR code=E9999' from archive id=decoy")
        (out / name).write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
