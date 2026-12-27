"""Check repository-relative links and heading anchors without external dependencies."""
from pathlib import Path
import re
from urllib.parse import unquote
import os
root = Path(__file__).resolve().parents[1]
os.chdir(root)
files = {}
for folder, dirs, names in os.walk('.'):
    dirs[:] = [d for d in dirs if d not in {'node_modules', 'dist', '.git', 'target', '.astro', 'build'}]
    for name in names:
        if name.endswith('.md'):
            p = Path(folder, name)
            files[p] = re.sub(r'^```.*?^```[^\n]*', '', p.read_text(), flags=re.M | re.S)
errors = []
count = 0
for p, text in files.items():
    for url in re.findall(r'\]\(([^ )]+)\)', text):
        if ':' in url or url.startswith('/'):
            continue
        count += 1
        path, _, anchor = unquote(url).partition('#')
        target = Path(os.path.normpath(p.parent / path)) if path else p
        if not target.exists():
            errors.append((p, url))
        elif anchor:
            anchors = [re.sub(r'[^\w -]', '', h.lower()).replace(' ', '-') for h in re.findall('^#+ (.+)', files.get(target, ''), re.M)]
            if anchor not in anchors:
                errors.append((p, url))
for p, url in errors:
    print(p, url)
print(f'{len(files)} documents, {count} local links, {len(errors)} errors')
raise SystemExit(bool(errors))
