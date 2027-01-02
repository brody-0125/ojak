"""Regression cases for CI selection. Run with python3 tools/test-ci-scope.py."""
from contextlib import chdir
from fnmatch import fnmatchcase
import subprocess
import tempfile
import unittest
from pathlib import Path

from ci_scope import ALL, GO, NODE, RUST, SPRING, affected, changed_files, select


class ScopeTest(unittest.TestCase):
    def test_documentation_and_cli(self):
        self.assertFalse(affected("docs/releases.md"))
        self.assertEqual(affected("platform/docs/events.md"), {"platform", "npm"})
        p = select(["CHANGELOG.md", "platform/lib/sendevent.js", "platform/test/sendevent.test.js"])
        self.assertTrue(p["platform"] and p["npm"])
        self.assertFalse(any(p[k] for k in ("go", "rust", "node", "spring", "jvm", "pkg_go", "pkg_rust")))

    def test_shared_and_unknown(self):
        for path in ["platform/test/header-vectors.tsv", "platform/lib/generation/generate.js",
                     "examples/commerce/specs/proto/v1.proto", "platform/policy.yaml",
                     ".github/workflows/ci.yml", "new/unknown", "THIRD_PARTY_NOTICES.md"]:
            self.assertEqual(affected(path), ALL, path)
        for base in ["", "0" * 40, "missing"]:
            self.assertEqual(select(changed_files(base)), select(None))
        self.assertEqual(select(None)["go"], GO)
        self.assertTrue(select(None)["pkg_rust"])

    def test_consumers(self):
        self.assertEqual(select(["platform/runtime/go/http.go"])["go"], [GO[0], *GO[2:]])
        self.assertEqual(select(["platform/runtime/node/index.ts"])["node"], NODE)
        self.assertEqual(select(["platform/runtime/rust/lib.rs"])["rust"], [RUST[0], RUST[2]])
        self.assertEqual(select(["platform/runtime/rust-http/lib.rs"])["rust"], [RUST[1], RUST[3]])
        self.assertTrue(select(["platform/runtime/java/build.gradle"])["spring"])
        self.assertTrue(select([SPRING + "/gradlew"])["jvm"])
        self.assertEqual(select([NODE[1] + "/app.ts", GO[3] + "/service.go"])["node"], [NODE[1]])
        self.assertEqual(select([GO[3] + "/service.go"])["go"], [GO[3]])
        self.assertTrue(select([GO[3] + "/go.mod"])["pkg_go"])

    def test_release_version_bump(self):
        # Release requires all four push workflows on the same commit.
        self.assertEqual(select(["platform/package.json", "CHANGELOG.md"]), select(None))
        for workflow in ("images", "integration"):
            filters = Path(".github/workflows", workflow + ".yml").read_text().split("  push:", 1)[1]
            patterns = [s.strip()[3:-1] for s in filters.splitlines() if s.strip().startswith("- '")]
            selected = False
            for pattern in patterns:
                if fnmatchcase("platform/package.json", pattern.lstrip("!")):
                    selected = not pattern.startswith("!")
            self.assertTrue(selected, workflow)

    def test_history(self):
        with tempfile.TemporaryDirectory() as tmp:
            def git(*args):
                return subprocess.check_output(["git", "-C", tmp, *args], text=True).strip()

            git("init", "-q")
            git("config", "user.email", "fixture@example.invalid")
            git("config", "user.name", "Fixture")
            old, new = "platform/lib/a.js", "docs/new\nname.md"
            for path in (old, new):
                Path(tmp, path).parent.mkdir(parents=True, exist_ok=True)
            Path(tmp, old).write_text("example")
            git("add", ".")
            git("commit", "-qm", "base")
            base = git("rev-parse", "HEAD")
            git("mv", old, new)
            git("commit", "-qm", "rename")
            with chdir(tmp):
                self.assertCountEqual(changed_files(base), [old, new])
                self.assertTrue(select(changed_files(base))["platform"])


if __name__ == "__main__":
    unittest.main()
