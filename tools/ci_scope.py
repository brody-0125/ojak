"""Select CI jobs for the exact PR merge or push. Unknown changes run everything."""
import json
import os
import re
import subprocess

APP = "examples/commerce/"
RUNTIME = "platform/runtime/"
NODE = [APP + p for p in ("frontend", "services/display", "services/storefront-bff")]
GO = [RUNTIME + "go", "platform/kkachi"] + [
    APP + p for p in ("auth/gateway", "services/point", "services/promotion", "services/shipping")
]
RUST = [APP + "services/inventory", APP + "terminal", RUNTIME + "rust", RUNTIME + "rust-http"]
SPRING = APP + "services/spring"
MATRIX = {"node": NODE, "go": GO, "rust": RUST}
FLAGS = {"platform", "spring", "npm", "pkg_go", "jvm", "pkg_rust"}
ALL = FLAGS.union(*MATRIX.values())


def affected(path):
    # Only repository prose is independent. The CLI packages platform/docs.
    if path.startswith("docs/") or path in (
        "README.md", "README.ko.md", "CONTRIBUTING.md", "CONTRIBUTING.ko.md", "SECURITY.md",
        "SECURITY.ko.md", "AGENTS.md", "CLAUDE.md", "CHANGELOG.md", "CHANGELOG.ko.md",
    ):
        return set()
    if path == "tools/check-docs.py":
        return set()
    if path.startswith(("platform/lib/languages/", "platform/lib/generation/")) or path in (
        "platform/test/header-vectors.tsv", "platform/lib/codegen.js", "platform/lib/fields.js"
    ):
        return ALL
    if path.startswith(RUNTIME + "go/"):
        return {"platform", "pkg_go", *GO} - {"platform/kkachi"}
    if path.startswith(RUNTIME + "rust/"):
        return {"platform", "pkg_rust", RUST[0], RUST[2]}
    if path.startswith(RUNTIME + "rust-http/"):
        return {"platform", "pkg_rust", RUST[1], RUST[3]}
    if path.startswith(RUNTIME + "java/"):
        return {"platform", "spring", "jvm"}
    if path.startswith(RUNTIME + "node/"):
        return {"platform", "npm", *NODE}
    if path.startswith(SPRING + "/"):
        return {"platform", "spring", "npm", "jvm"}
    for directory in NODE + GO + RUST:
        if path.startswith(directory + "/"):
            # The CLI tests use the commerce workspace as a fixture.
            if directory == "platform/kkachi":
                return {"platform", directory}
            if directory in GO:
                return {"platform", "npm", "pkg_go", directory}
            return {"platform", "npm", directory}
    if path.startswith("platform/test/"):
        if path.endswith(("/support.js", "/local-integration.test.js")) or "/fixtures/" in path:
            return {"platform", "npm"}
        return {"platform"}
    if path.startswith(("platform/lib/", "platform/portal/", "platform/seopdari/", "platform/docs/",
                        "platform/external/", "platform/init/", "platform/release/")) or path in (
        "platform/main.js", "platform/ojak.js", "platform/pack-notices.mjs",
        "platform/README.md", "platform/README.ko.md", "tools/test-npm-packages.sh",
    ):
        return {"platform", "npm"}
    if path in ("jitpack.yml", "tools/test-jvm-package.sh"):
        return {"spring", "jvm"}
    return ALL


def select(paths):
    targets = set().union(*(affected(p) for p in paths)) if paths else ALL
    result = {name: [d for d in dirs if d in targets] for name, dirs in MATRIX.items()}
    result.update({name: name in targets for name in sorted(FLAGS)})
    return result


def changed_files(base):
    if not re.fullmatch("[0-9a-f]{40}", base) or base == "0" * 40:
        return None
    # Include deletions and both sides of renames. Never put filenames in job outputs.
    result = subprocess.run(["git", "diff", "--name-only", "--no-renames", "-z", base, "HEAD", "--"],
                            stdout=subprocess.PIPE)
    if result.returncode:
        return None
    return [os.fsdecode(p) for p in result.stdout.split(b"\0") if p]


if __name__ == "__main__":
    plan = select(changed_files(os.environ.get("BASE_SHA", "")))
    for key, value in plan.items():
        print(key + "=" + json.dumps(value, separators=(",", ":")))
