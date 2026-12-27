"""Check the Go module and prepare isolated crates.io packages with Python 3.11+."""
import argparse
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
from tempfile import TemporaryDirectory
import tomllib

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / 'platform/runtime'
REPO = 'github.com/brody-0125/ojak'
GO = RUNTIME / 'go'
MODULE = REPO + '/platform/runtime/go'
CRATES = {'ojak_kafka': ('rust', 'gateway'), 'ojak_http': ('rust-http', 'gateway_http')}
NOTICES = ('LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md')
VECTORS = ROOT / 'platform/test/header-vectors.tsv'


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def run(path, *args, **env):
    print('+', *args, flush=True)
    subprocess.run(args, cwd=path, env={**os.environ, **env}, check=True)


def check_go(version, execute):
    require((GO / 'go.mod').read_text().splitlines()[0] == 'module ' + MODULE, 'Wrong Go module path')
    require((GO / 'testdata/header-vectors.tsv').read_bytes() == VECTORS.read_bytes(),
            'Refresh platform/runtime/go/testdata/header-vectors.tsv from platform/test')
    for file in NOTICES:
        require((GO / file).is_file() and (GO / file).read_bytes() == (ROOT / file).read_bytes(),
                f'Refresh platform/runtime/go/{file} from the repository root')
    if execute:
        # A consumer receives only this subdirectory. Also check the local replace directives.
        with TemporaryDirectory() as tmp:
            module = shutil.copytree(GO, Path(tmp) / 'go')
            run(module, 'go', 'vet', '-mod=readonly', './...', GOWORK='off')
            run(module, 'go', 'test', '-mod=readonly', './...', GOWORK='off')
        for service in ('auth/gateway', 'services/point', 'services/promotion', 'services/shipping'):
            run(ROOT / 'examples/commerce' / service, 'go', 'test', '-mod=readonly', './...', GOWORK='off')
    print(f'Go module {MODULE}@v{version} uses Git tag platform/runtime/go/v{version}')


def locked_dependencies(path, name, version):
    packages = tomllib.loads((path / 'Cargo.lock').read_text())['package']
    local = [item for item in packages if 'source' not in item]
    require(len(local) == 1 and (local[0]['name'], local[0]['version']) == (name, version),
            f'Wrong package in {path}/Cargo.lock')
    return [item for item in packages if 'source' in item]


def stage(path, name, version):
    folder, local = CRATES[name]
    source = RUNTIME / folder
    manifest = (source / 'Cargo.toml').read_text()
    package = tomllib.loads(manifest)['package']
    require((package['name'], package['version'], package['license']) == (local, version, 'Apache-2.0'),
            f'Check the package name, version and license in {source}/Cargo.toml')
    dependencies = locked_dependencies(source, local, version)
    path.mkdir()
    for directory in ('src', 'tests'):
        if (source / directory).exists():
            shutil.copytree(source / directory, path / directory)
    for file in NOTICES:
        shutil.copyfile(ROOT / file, path / file)
    shutil.copyfile(source / 'Cargo.lock', path / 'Cargo.lock')
    shutil.copyfile(source / 'README.md', path / 'README.md')
    require(f'{name} = "{version}"' in (path / 'README.md').read_text(), f'Update {source}/README.md')
    # Keep the workspace names used by generated commerce clients intact.
    public = f'''name = "{name}"
repository = "https://{REPO}"
documentation = "https://docs.rs/{name}"
readme = "README.md"
publish = ["crates-io"]'''
    manifest = manifest.replace(f'name = "{local}"', public, 1)
    require(tomllib.loads(manifest)['package']['name'] == name, 'Cannot set public crate name')
    (path / 'Cargo.toml').write_text(manifest)
    if name == 'ojak_http':
        headers = path / 'src/headers.rs'
        include = '../../../test/header-vectors.tsv'
        require(include in headers.read_text(), 'Check the HTTP header test fixture path')
        headers.write_text(headers.read_text().replace(include, '../tests/header-vectors.tsv'))
        shutil.copyfile(VECTORS, path / 'tests/header-vectors.tsv')
        policy = path / 'tests/policy.rs'
        policy.write_text(policy.read_text().replace(local + '::', name + '::'))
    return dependencies


def package_crate(path, name, args, dependencies):
    # Keep registry credentials out of dependency builds and tests.
    token = os.environ.pop('CARGO_REGISTRY_TOKEN', None)
    target = path.parent / 'target'
    env = {'CARGO_TARGET_DIR': str(target)}
    # Cargo updates the root name in the temporary lockfile. Preserve the dependency graph.
    run(path, 'cargo', 'fetch', **env)
    require(locked_dependencies(path, name, args.version) == dependencies, f'{name} dependencies changed')
    run(path, 'cargo', 'test', '--locked', **env)
    publish = ('cargo', 'publish', '--registry', 'crates-io', '--locked')
    run(path, *publish, '--dry-run', **env)
    # A dry run validates the upload but can discard its temporary archive.
    # Build a persistent .crate for inspection and the Actions artifact.
    run(path, 'cargo', 'package', '--locked', '--target-dir', str(target), **env)
    base = f'{name}-{args.version}'
    artifact = target / 'package' / (base + '.crate')
    with tarfile.open(artifact) as archive:
        files = set(archive.getnames())
        required = [*NOTICES, 'README.md', 'Cargo.toml', 'src/lib.rs']
        if name == 'ojak_http':
            required += ['tests/header-vectors.tsv', 'tests/policy.rs']
        for file in required:
            require(f'{base}/{file}' in files, f'Missing {file} in {artifact.name}')
    args.out.mkdir(exist_ok=True, parents=True)
    print(shutil.copyfile(artifact, args.out / artifact.name))
    if args.publish:
        if token:
            env['CARGO_REGISTRY_TOKEN'] = token
        # The same sources passed cargo test, publish --dry-run and package above.
        run(path, *publish, '--no-verify', **env)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('action', choices=('check', 'go', 'rust'))
    parser.add_argument('version', help='release version without a v prefix')
    parser.add_argument('--out', type=Path, default=ROOT / 'platform/packed')
    parser.add_argument('--crate', choices=CRATES, action='append')
    parser.add_argument('--publish', action='store_true', help='upload one validated crate to crates.io')
    args = parser.parse_args()
    if not re.fullmatch(r'1\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)', args.version):
        parser.error('Expected a stable 1.x.y version. Go v2 requires a new module path.')
    if args.crate and len(args.crate) != 1:
        parser.error('Select exactly one --crate or omit it to check both')
    if args.publish and (args.action != 'rust' or not args.crate):
        parser.error('--publish requires rust and exactly one --crate')
    if args.action == 'go' and args.crate:
        parser.error('Use --crate only with check or rust')
    if args.action != 'rust':
        check_go(args.version, args.action == 'go')
    if args.action != 'go':
        with TemporaryDirectory() as tmp:
            for name in args.crate or CRATES:
                path = Path(tmp) / name
                dependencies = stage(path, name, args.version)
                print(f'Prepared {name} {args.version} with {len(dependencies)} locked dependencies')
                if args.action == 'rust':
                    package_crate(path, name, args, dependencies)


if __name__ == '__main__':
    main()
