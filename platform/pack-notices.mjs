// Keep npm distributions in sync with the notices at the repository root.
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';

for (const name of ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md']) {
  copyFileSync(join(import.meta.dirname, '..', name), join(process.argv[2] ?? import.meta.dirname, name));
}
