import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parents[1]


class IsolatedModeTests(unittest.TestCase):
    """Every script must load its sibling modules under `python3 -I`.

    Agents are told to run kit scripts with `-I`, which drops the script
    folder from sys.path, so a bare sibling import fails without the guard.
    """

    def test_every_script_imports_under_isolated_mode(self):
        scripts = sorted(SCRIPTS_DIR.glob('*.py'))
        self.assertTrue(scripts)
        with tempfile.TemporaryDirectory() as cwd:
            for script in scripts:
                with self.subTest(script=script.name):
                    # Importing (not running) each file covers library modules and entry
                    # scripts alike, without depending on any script's CLI arguments.
                    code = (
                        'import runpy, sys; '
                        f'runpy.run_path({str(script)!r}, run_name="isolated_import_check")'
                    )
                    result = subprocess.run(
                        [sys.executable, '-I', '-c', code],
                        cwd=cwd, capture_output=True, text=True, timeout=60,
                    )
                    self.assertNotIn('ModuleNotFoundError', result.stderr, result.stderr)
                    self.assertEqual(result.returncode, 0, result.stderr)

    def test_entry_scripts_show_help_under_isolated_mode(self):
        # Entry scripts with an argparse CLI; package_skill.py takes positional
        # arguments only and is covered by the import check above.
        entries = [p for p in sorted(SCRIPTS_DIR.glob('*.py'))
                   if '__main__' in (text := p.read_text(encoding='utf-8'))
                   and 'argparse' in text]
        self.assertTrue(entries)
        with tempfile.TemporaryDirectory() as cwd:
            for script in entries:
                with self.subTest(script=script.name):
                    result = subprocess.run(
                        [sys.executable, '-I', str(script), '--help'],
                        cwd=cwd, capture_output=True, text=True, timeout=60,
                    )
                    self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == '__main__':
    unittest.main()
