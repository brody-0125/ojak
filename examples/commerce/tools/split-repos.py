#!/usr/bin/env python3
"""예시를 실제 운영처럼 서비스마다 저장소 하나로 나눈다. 일부 저장소에는 서비스가 여럿 들어간다.

사용법: python3 tools/split-repos.py <만들 폴더>
각 저장소는 자기 스펙과 ojak.yaml만 가진다. 다른 서비스의 스펙은 ojak이 레지스트리에서 읽는다.
"""
import glob, os, shutil, subprocess, sys
import yaml

SOURCE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TARGET = os.path.abspath(sys.argv[1]) if len(sys.argv) == 2 else sys.exit(__doc__)
if os.path.exists(TARGET):
    sys.exit(f'이미 있는 폴더입니다: {TARGET}')
MONOREPOS = {'commerce-core': ['claim', 'order', 'payment', 'settlement', 'wms'], 'front': ['web', 'web-tracking']}
IGNORED = shutil.ignore_patterns('node_modules', 'target', 'build', '.gradle', 'dist', 'bin')


def config(file):
    with open(file, encoding='utf8') as f:
        return yaml.safe_load(f)


running = [f for p in ('services/*', 'services/*/*', 'terminal', 'frontend/apps/*') for f in glob.glob(f'{SOURCE}/{p}/ojak.yaml')]
folders = {config(f)['service']: os.path.dirname(f) for f in running}
specs_only = {config(f)['service']: f for f in glob.glob(f'{SOURCE}/platform/external/*.yaml')}
repo_of = {service: repo for repo, services in MONOREPOS.items() for service in services}
specs = [f for p in ('*/*', 'proto/commerce/wms/v1/*') for f in glob.glob(f'{SOURCE}/specs/{p}') if os.path.isfile(f)]

for service in sorted({*folders, *specs_only}):
    repo = f'{TARGET}/{repo_of.get(service, service)}'
    folder = f'{repo}/services/{service}' if service in repo_of else repo
    if service in folders:
        shutil.copytree(folders[service], folder, ignore=IGNORED, dirs_exist_ok=True)
    else:
        os.makedirs(folder)
        shutil.copy(specs_only[service], f'{folder}/ojak.yaml')
    if any('graphql' in use for use in config(f'{folder}/ojak.yaml').get('uses', {}).values()):
        # GraphQL 쿼리는 쓰는 저장소가 가진다.
        shutil.copytree(f'{SOURCE}/services/display/queries', f'{repo}/queries', dirs_exist_ok=True)
        with open(f'{folder}/ojak.yaml', encoding='utf8') as f:
            text = f.read()
        with open(f'{folder}/ojak.yaml', 'w', encoding='utf8') as f:
            f.write(text.replace('services/display/queries', 'queries'))
    for file in specs:
        owner = 'wms' if '/proto/' in file else os.path.basename(file).split('.')[0]
        if owner == service:
            copy = repo + file[len(SOURCE):]
            os.makedirs(os.path.dirname(copy), exist_ok=True)
            shutil.copy(file, copy)

for repo in sorted(os.listdir(TARGET)):
    subprocess.run('git init -q -b main && git add -A && git -c user.name=example -c user.email=example@example.com commit -qm "예시에서 나눔"', shell=True, cwd=f'{TARGET}/{repo}', check=True)
print(f'저장소 {len(os.listdir(TARGET))}개를 만들었습니다: {" ".join(sorted(os.listdir(TARGET)))}')
