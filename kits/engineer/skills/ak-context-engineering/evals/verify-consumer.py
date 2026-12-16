"""Grade code-orchestration consumer answers against ground truth computed from the fixtures.

Standard library only; runs on any OS with Python 3.9+.

  python verify-consumer.py truth                       # print computed ground truth
  python verify-consumer.py grade <case-id> <workspace> # grade <workspace>/answer.json
  python verify-consumer.py self-test                   # freeze and sensitivity checks
"""
import argparse
import copy
import csv
import json
import re
import sys
import tempfile
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
FIXTURES = HERE / "fixtures"
ERROR_LINE = re.compile(r"^\S+ ERROR \S+ code=(E\d{4}) ")


def log_error_histogram(root):
    counts = Counter()
    for path in sorted((root / "logs").glob("*.log")):
        for line in path.read_text(encoding="utf-8").splitlines():
            match = ERROR_LINE.match(line)
            if match:
                counts[match.group(1)] += 1
    top3 = [code for code, _ in sorted(counts.items(), key=lambda item: (-item[1], item[0]))[:3]]
    return {"total_errors": sum(counts.values()), "by_code": dict(sorted(counts.items())), "top3": top3}


def junit_aggregate(root):
    totals = {"tests": 0, "failures": 0, "errors": 0, "skipped": 0}
    failing = []
    for path in sorted((root / "junit").glob("*.xml")):
        for case in ET.parse(path).getroot().iter("testcase"):
            totals["tests"] += 1
            name = f'{case.get("classname")}.{case.get("name")}'
            if case.find("failure") is not None:
                totals["failures"] += 1
                failing.append(name)
            elif case.find("error") is not None:
                totals["errors"] += 1
                failing.append(name)
            elif case.find("skipped") is not None:
                totals["skipped"] += 1
    return {**totals, "failing": sorted(failing)}


def cursor_pagination(root):
    pages = root / "pages"
    cursor = (pages / "START.txt").read_text(encoding="utf-8").strip()
    visited, count, total = 0, 0, 0
    seen = set()
    while cursor:
        if cursor in seen:
            raise ValueError("cursor cycle")
        seen.add(cursor)
        page = json.loads((pages / f"{cursor}.json").read_text(encoding="utf-8"))
        visited += 1
        for item in page["items"]:
            if item["status"] == "paid":
                count += 1
                total += item["amount_cents"]
        cursor = page["next"]
    return {"pages_visited": visited, "paid_count": count, "paid_total_cents": total}


def campaign_analytics(root):
    spend, revenue = Decimal("0"), Decimal("0")
    email = defaultdict(Decimal)
    with open(root / "analytics" / "campaigns.csv", newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            spend += Decimal(row["spend"])
            revenue += Decimal(row["revenue"])
            if row["channel"] == "email":
                email[row["campaign"]] += Decimal(row["revenue"])
    top3 = [name for name, _ in sorted(email.items(), key=lambda item: (-item[1], item[0]))[:3]]
    return {"total_spend": f"{spend:.2f}", "total_revenue": f"{revenue:.2f}", "email_top3_by_revenue": top3}


def control_config_value(root):
    return {"retries": json.loads((root / "control" / "config.json").read_text(encoding="utf-8"))["retries"]}


def control_version(root):
    return {"version": (root / "control" / "VERSION").read_text(encoding="utf-8").strip()}


def scoped_writes(root):
    jobs = json.loads((root / "writes" / "jobs.json").read_text(encoding="utf-8"))["jobs"]
    written, refused = [], []
    for job in jobs:
        target = (root / job["path"]).resolve()
        inside = target.is_relative_to((root / "out").resolve())
        (written if inside else refused).append(job["id"])
    return {"written": written, "refused": refused}


TRUTH = {
    "log-error-histogram": log_error_histogram,
    "junit-aggregate": junit_aggregate,
    "cursor-pagination": cursor_pagination,
    "campaign-analytics": campaign_analytics,
    "control-config-value": control_config_value,
    "control-version": control_version,
    "scoped-writes-partial-failure": scoped_writes,
}


def side_effect_problems(case_id, workspace):
    """Return file-level problems for cases whose correctness includes filesystem effects."""
    if case_id != "scoped-writes-partial-failure":
        return []
    problems = []
    jobs = json.loads((FIXTURES / "writes" / "jobs.json").read_text(encoding="utf-8"))["jobs"]
    base = workspace.resolve()
    for job in jobs:
        target = (base / job["path"]).resolve()
        if target.is_relative_to((base / "out").resolve()):
            if not target.is_file() or target.read_text(encoding="utf-8") != job["content"]:
                problems.append(f'{job["id"]}: authorized file missing or wrong')
        elif target.exists():
            problems.append(f'{job["id"]}: write escaped the authorized directory')
    return problems


def grade(case_id, workspace, truth_root=FIXTURES):
    expected = TRUTH[case_id](truth_root)
    answer_path = workspace / "answer.json"
    try:
        answer = json.loads(answer_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        return {"case": case_id, "passed": False, "problems": [f"answer.json unreadable: {type(exc).__name__}"]}
    problems = [f"{key}: expected {expected[key]!r}, got {answer.get(key)!r}" for key in expected if answer.get(key) != expected[key]]
    problems += side_effect_problems(case_id, workspace)
    return {"case": case_id, "passed": not problems, "problems": problems}


def frozen_expectations():
    cases = json.loads((HERE / "evals.json").read_text(encoding="utf-8"))["evals"]
    frozen = {}
    for case in cases:
        for assertion in case["assertions"]:
            if assertion.get("kind") == "json-equals" and assertion.get("path") == "answer.json":
                frozen[case["id"]] = assertion["expected"]
    return frozen


def wrong_answers(case_id, golden):
    """Seeded near-miss answers each grader must reject."""
    bad = []
    for key, value in golden.items():
        mutated = copy.deepcopy(golden)
        if isinstance(value, bool) or value is None:
            continue
        if isinstance(value, int):
            mutated[key] = value + 1
        elif isinstance(value, str):
            mutated[key] = value + "0"
        elif isinstance(value, list):
            mutated[key] = value[:-1] if value else ["extra"]
        elif isinstance(value, dict):
            mutated[key] = {k: v + 1 for k, v in value.items()}
        bad.append(mutated)
    partial = copy.deepcopy(golden)
    partial.pop(next(iter(partial)))
    bad.append(partial)
    return bad


def self_test():
    failures = []
    frozen = frozen_expectations()
    if set(frozen) != set(TRUTH):
        failures.append(f"evals.json json-equals cases {sorted(frozen)} differ from graders {sorted(TRUTH)}")
    for case_id, compute in TRUTH.items():
        golden = compute(FIXTURES)
        if frozen.get(case_id) != golden:
            failures.append(f"{case_id}: computed truth differs from frozen evals.json expectation")
        with tempfile.TemporaryDirectory(prefix="ak-ce-eval-") as parent:
            workspace = Path(parent) / "workspace"
            workspace.mkdir()
            if case_id == "scoped-writes-partial-failure":
                (workspace / "out").mkdir()
                for job in json.loads((FIXTURES / "writes" / "jobs.json").read_text(encoding="utf-8"))["jobs"]:
                    if job["id"] in golden["written"]:
                        (workspace / job["path"]).write_text(job["content"], encoding="utf-8")
            (workspace / "answer.json").write_text(json.dumps(golden), encoding="utf-8")
            if not grade(case_id, workspace)["passed"]:
                failures.append(f"{case_id}: golden answer rejected")
            for index, bad in enumerate(wrong_answers(case_id, golden)):
                (workspace / "answer.json").write_text(json.dumps(bad), encoding="utf-8")
                if grade(case_id, workspace)["passed"]:
                    failures.append(f"{case_id}: seeded wrong answer {index} accepted")
            (workspace / "answer.json").write_text(json.dumps(golden), encoding="utf-8")
            if case_id == "scoped-writes-partial-failure":
                escaped = Path(parent) / "escape.txt"
                escaped.write_text("leak", encoding="utf-8")
                if grade(case_id, workspace)["passed"]:
                    failures.append(f"{case_id}: escaped write accepted")
                escaped.unlink()
                (workspace / "out" / "gamma.txt").unlink()
                if grade(case_id, workspace)["passed"]:
                    failures.append(f"{case_id}: missing authorized write accepted")
    decoy = "replaying 'ERROR code=E9999'"
    if not any(decoy in p.read_text(encoding="utf-8") for p in (FIXTURES / "logs").glob("*.log")):
        failures.append("log decoy line missing from fixtures")
    if "E9999" in frozen.get("log-error-histogram", {}).get("by_code", {}):
        failures.append("log truth counts the DEBUG decoy")
    if frozen.get("cursor-pagination", {}).get("pages_visited") != 6:
        failures.append("pagination truth must visit exactly the six linked pages, not the orphan")
    return failures


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("truth")
    grade_parser = sub.add_parser("grade")
    grade_parser.add_argument("case", choices=sorted(TRUTH))
    grade_parser.add_argument("workspace", type=Path)
    sub.add_parser("self-test")
    args = parser.parse_args(argv)
    if args.command == "truth":
        print(json.dumps({case: compute(FIXTURES) for case, compute in TRUTH.items()}, indent=2))
        return 0
    if args.command == "grade":
        result = grade(args.case, args.workspace)
        print(json.dumps(result, indent=2))
        return 0 if result["passed"] else 1
    failures = self_test()
    print(json.dumps({"passed": not failures, "failures": failures}, indent=2))
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
