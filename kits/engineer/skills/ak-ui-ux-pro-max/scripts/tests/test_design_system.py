import csv
import json
import re
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))

import core  # noqa: E402
from design_system import (  # noqa: E402
    PALETTE_ROLES,
    DesignSystemGenerator,
    format_ascii_box,
    format_markdown,
    format_master_md,
    palette_colors,
    persist_design_system,
    readable_token,
)

DATA = SCRIPTS.parent / "data"


def header(name):
    with open(DATA / name, encoding="utf-8", newline="") as f:
        return next(csv.reader(f))


class DataColumnsTest(unittest.TestCase):
    """Every column the search scripts read must exist in the bundled data."""

    def test_domain_columns_exist(self):
        for domain, config in core.CSV_CONFIG.items():
            cols = set(header(config["file"]))
            for col in config["search_cols"] + config["output_cols"]:
                self.assertIn(col, cols, f"{domain}: {config['file']} lacks {col!r}")

    def test_stack_columns_exist(self):
        for stack, config in core.STACK_CONFIG.items():
            cols = set(header(config["file"]))
            for col in core._STACK_COLS["search_cols"] + core._STACK_COLS["output_cols"]:
                self.assertIn(col, cols, f"{stack}: {config['file']} lacks {col!r}")


class DesignSystemColorsTest(unittest.TestCase):
    def test_colors_come_from_the_matched_palette(self):
        result = DesignSystemGenerator().generate("fintech banking app", "Test")
        colors = result["colors"]
        with open(DATA / "colors.csv", encoding="utf-8", newline="") as f:
            palettes = {
                (r["Primary"], r["Secondary"], r["Accent"], r["Background"], r["Foreground"])
                for r in csv.DictReader(f)
            }
        picked = (colors["primary"], colors["secondary"], colors["cta"],
                  colors["background"], colors["text"])
        self.assertIn(picked, palettes)


    def test_every_role_comes_from_the_same_matched_row(self):
        for query in ("gaming esports", "fintech banking app", "zzqxv wq"):
            with self.subTest(query=query):
                colors = DesignSystemGenerator().generate(query, "Test")["colors"]
                self.assertTrue(any(
                    all(colors[key] == row[col] for key, col, _, _, _ in PALETTE_ROLES)
                    for row in palettes()
                ), colors)


def luminance(hex_color):
    h = hex_color.lstrip("#")
    r, g, b = (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    lin = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in (r, g, b)]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def contrast(a, b):
    hi, lo = sorted((luminance(a), luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


# (background, foreground, minimum ratio) pairs the component CSS renders or the
# palette table offers.
CSS_PAIRS = [
    ("primary", "on_primary", 4.5),
    ("destructive", "on_destructive", 4.5),
    ("cta", "on_cta", 4.5),
    ("secondary", "on_secondary", 4.5),
    ("card", "card_foreground", 4.5),
    ("background", "text", 4.5),  # also the input outline (needs 3:1, WCAG 1.4.11)
    ("background", "ring", 3.0),  # input focus ring
    ("card", "text", 3.0),  # input outline against its surrounding card
    ("card", "ring", 3.0),  # focus ring on an input inside a card or modal
    ("background", "muted_foreground", 4.5),
    ("card", "muted_foreground", 4.5),
    ("muted", "muted_foreground", 4.5),
]


def palettes():
    with open(DATA / "colors.csv", encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def css_block(md, selector):
    start = md.index(selector + " {")
    return md[start:md.index("}", start)]


class PaletteTokensTest(unittest.TestCase):
    """Component CSS uses the palette's on-colors, card and border tokens."""

    def check_palette(self, row):
        design = {"project_name": "T", "colors": palette_colors(row)}
        md = format_master_md(design)
        btn = css_block(md, ".btn-primary")
        self.assertIn(f"background: {row['Accent']};", btn)
        self.assertIn(f"color: {row['On Accent']};", btn)
        secondary = css_block(md, ".btn-secondary")
        self.assertIn(f"background: {row['Secondary']};", secondary)
        self.assertIn(f"color: {row['On Secondary']};", secondary)
        modal = css_block(md, ".modal")
        self.assertIn(f"background: {row['Card']};", modal)
        self.assertIn(f"color: {row['Card Foreground']};", modal)
        card = css_block(md, ".card")
        self.assertIn(f"background: {row['Card']};", card)
        self.assertIn(f"color: {row['Card Foreground']};", card)
        self.assertIn(f"border: 1px solid {row['Foreground']};", css_block(md, ".input"))
        focus = css_block(md, ".input:focus")
        self.assertIn(f"outline: 2px solid {row['Ring']};", focus)
        self.assertIn("outline-offset: 2px;", focus)
        self.assertNotIn("outline: none", focus)
        self.assertNotIn("color-mix(", focus)
        for _, col, _, css_var, _ in PALETTE_ROLES:
            self.assertIn(f"`{row[col]}` | `{css_var}`", md)
        self.assertNotIn("white;", md)
        self.assertNotIn("#E2E8F0;", md)

    def test_dark_palette(self):
        row = min(palettes(), key=lambda r: luminance(r["Background"]))
        self.assertLess(luminance(row["Background"]), 0.05)
        self.check_palette(row)

    def test_light_palette(self):
        row = max(palettes(), key=lambda r: luminance(r["Background"]))
        self.assertGreater(luminance(row["Background"]), 0.8)
        self.check_palette(row)

    def test_every_palette_defines_every_role(self):
        for row in palettes():
            for _, col, _, _, _ in PALETTE_ROLES:
                self.assertRegex(row[col], r"^(#[0-9A-Fa-f]{6}|rgba?\([0-9., ]+\))$",
                                 f"{row['Product Type']}: {col}")

    def test_missing_palette_falls_back_to_a_coherent_light_palette(self):
        colors = palette_colors({})
        self.assertGreater(luminance(colors["card"]), 0.8)
        for bg, fg, minimum in CSS_PAIRS:
            self.assertGreaterEqual(contrast(colors[bg], colors[fg]), minimum, (bg, fg))

    def test_fallback_is_the_saas_general_palette(self):
        row = next(r for r in palettes() if r["Product Type"] == "SaaS (General)")
        fallback = palette_colors({})
        for key, col, _, _, _ in PALETTE_ROLES:
            self.assertEqual(fallback[key], row[col], col)

    def test_every_palette_meets_contrast_for_rendered_pairs(self):
        for row in palettes():
            colors = palette_colors(row)
            for bg, fg, minimum in CSS_PAIRS:
                self.assertGreaterEqual(contrast(colors[bg], colors[fg]), minimum,
                                        f"{row['Product Type']}: {bg}/{fg}")

    def test_every_role_is_listed_in_all_outputs(self):
        for product in ("Gaming", "SaaS (General)"):
            row = next(r for r in palettes() if r["Product Type"] == product)
            design = {"project_name": "T", "colors": palette_colors(row)}
            for fmt in (format_ascii_box, format_markdown, format_master_md):
                text = fmt(design)
                for _, col, label, css_var, _ in PALETTE_ROLES:
                    with self.subTest(product=product, output=fmt.__name__, role=col):
                        if fmt is format_ascii_box:
                            expected = rf"(?m)^\|\s*{re.escape(label)}:\s*{re.escape(row[col])}\s*\|$"
                        elif fmt is format_markdown:
                            expected = rf"(?m)^\| {re.escape(label)} \| {re.escape(row[col])} \|$"
                        else:
                            expected = rf"(?m)^\| {re.escape(label)} \| `{re.escape(row[col])}` \| `{re.escape(css_var)}` \|$"
                        self.assertRegex(text, expected)

    def test_generated_system_reads_on_colors(self):
        result = DesignSystemGenerator().generate("crypto trading dark dashboard", "Test")
        colors = result["colors"]
        match = [r for r in palettes() if r["Accent"] == colors["cta"]
                 and r["Background"] == colors["background"]]
        self.assertTrue(match)
        self.assertIn(colors["on_cta"], {r["On Accent"] for r in match})
        for text in (format_ascii_box(result), format_markdown(result)):
            self.assertIn(colors["on_cta"], text)
            self.assertIn(colors["border"], text)


class DecisionRulesTest(unittest.TestCase):
    def test_typed_ids_resolve_to_readable_entries(self):
        gen = DesignSystemGenerator()
        for rule in gen.reasoning_data:
            resolved = gen._apply_reasoning(rule["UI_Category"], {})["decision_rules"]
            raw = json.loads(rule["Decision_Rules"] or "{}")
            self.assertEqual(set(raw), set(resolved))
            for condition, entries in resolved.items():
                self.assertEqual(len(entries), len(raw[condition]))
                for entry in entries:
                    kind, _, value = entry.partition(": ")
                    self.assertIn(kind, {"Style", "Constraint", "Mode", "Pattern"}, entry)
                    self.assertNotRegex(value, r"^[a-z]+:", entry)
                    if kind == "Style":
                        self.assertIn(value, gen.style_names.values(), entry)

    def test_invalid_rule_values_are_ignored(self):
        gen = DesignSystemGenerator()
        self.assertEqual(gen._resolve_decision_rules({
            "if_a": None, "if_b": [None, 3, {}, "", "   "],
            "if_c": "style:minimalism-and-swiss-style",
            "if_d": ["constraint:wcag-aaa", False, "constraint:service-a-z", "constraint:data-zone"],
        }), {
            "if_a": [], "if_b": [],
            "if_c": ["Style: Minimalism & Swiss Style"],
            "if_d": ["Constraint: WCAG AAA", "Constraint: service A–Z", "Constraint: data zone"],
        })

    def test_rules_are_rendered_in_every_output(self):
        design = DesignSystemGenerator().generate("gaming esports", "Test")
        self.assertEqual(design["decision_rules"]["if_competitive"],
                         ["Constraint: add real time stats"])
        self.assertEqual(design["decision_rules"]["if_casual"],
                         ["Constraint: increase playfulness"])
        for fmt in (format_ascii_box, format_markdown, format_master_md):
            with self.subTest(output=fmt.__name__):
                text = fmt(design)
                self.assertIn("decision rules", text.lower())
                self.assertIn("If competitive", text)
                self.assertIn("If casual", text)
                self.assertIn("Constraint: add real time stats", text)
                self.assertIn("Constraint: increase playfulness", text)
                self.assertNotIn("constraint:", text)

    def test_constraint_acronyms_from_data(self):
        gen = DesignSystemGenerator()
        self.assertEqual(gen._resolve_rule_ref("constraint:abstract-doi-prominence"),
                         "Constraint: abstract DOI prominence")
        self.assertEqual(gen._resolve_rule_ref("constraint:waiting-room-eta"),
                         "Constraint: waiting room ETA")
        self.assertEqual(gen._resolve_rule_ref("constraint:art-bar"), "Constraint: art bar")

    def test_master_rules_section_is_separated(self):
        design = {"project_name": "T", "decision_rules": {"if_x": ["Constraint: y"]}}
        self.assertIn("---\n\n## Decision Rules", format_master_md(design))

    def test_long_ascii_action_wraps_as_one_bullet(self):
        action = "Constraint: " + " ".join(["word"] * 30)
        text = format_ascii_box({"project_name": "T", "decision_rules": {"if_x": [action]}})
        self.assertEqual(text.count("|       - "), 1)
        self.assertIn("|         word", text)

    def test_none_rules_are_ignored(self):
        self.assertNotIn("decision rules", format_markdown({"project_name": "T", "decision_rules": None}).lower())

    def test_no_empty_rule_section(self):
        design = {"project_name": "T", "decision_rules": {"if_empty": []}}
        for fmt in (format_ascii_box, format_markdown, format_master_md):
            self.assertNotIn("decision rules", fmt(design).lower())

    def test_unparseable_rules_become_empty(self):
        gen = DesignSystemGenerator()
        gen.reasoning_data = [{"UI_Category": "X", "Decision_Rules": "not json"}]
        self.assertEqual(gen._apply_reasoning("X", {})["decision_rules"], {})


class ReadableTokenTest(unittest.TestCase):
    def test_performance_tokens(self):
        self.assertEqual(readable_token("cost:low|drivers:none"), "Low cost")
        self.assertEqual(readable_token("cost:moderate|drivers:animation,blur"),
                         "Moderate cost (animation, blur)")

    def test_accessibility_tokens(self):
        self.assertEqual(
            readable_token("risk:conditional|requires:contrast-text-4.5,keyboard"),
            "Conditional risk (requires: 4.5:1 text contrast, keyboard access)")

    def test_plain_text_is_unchanged(self):
        self.assertEqual(readable_token("Good"), "Good")
        for text in ("Ratio 4.5:1", "https://example.com", "Note: use contrast",
                     "cost:low|unknown:foo", "cost:low|plain text"):
            self.assertEqual(readable_token(text), text)
        self.assertEqual(readable_token(""), "")
        self.assertEqual(readable_token("cost:"), "cost:")
        self.assertEqual(readable_token("cost:|risk:high"), "High risk")
        self.assertEqual(readable_token("cost:|drivers:blur"), "blur")

    def test_outputs_never_print_raw_tokens(self):
        result = DesignSystemGenerator().generate("fintech banking app", "Test")
        for text in (format_ascii_box(result), format_markdown(result), format_master_md(result)):
            self.assertNotIn("cost:", text)
            self.assertNotIn("risk:", text)


class PersistencePathsTest(unittest.TestCase):
    def test_master_and_page_references_follow_the_project_folder(self):
        design = DesignSystemGenerator().generate("fintech banking app", "Example Project")
        with TemporaryDirectory() as destination:
            persist_design_system(design, page="Account Summary", output_dir=destination)
            project = Path(destination) / "design-system" / "example-project"
            master = project / "MASTER.md"
            page = project / "pages" / "account-summary.md"

            master_text = master.read_text(encoding="utf-8")
            self.assertIn("[page overrides](pages/)", master_text)
            for actions in design["decision_rules"].values():
                for action in actions:
                    self.assertIn(action, master_text)
            self.assertTrue((master.parent / "pages").is_dir())
            self.assertIn("[Master file](../MASTER.md)", page.read_text(encoding="utf-8"))
            self.assertEqual((page.parent / "../MASTER.md").resolve(), master.resolve())


if __name__ == "__main__":
    unittest.main()
