#!/usr/bin/env node
// Copies the `#!/usr/bin/env node` shebang into packages/cli/dist/index.js and makes it
// executable on POSIX hosts (spec chapter 10 §8.2, step 3).
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SHEBANG = '#!/usr/bin/env node';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, 'packages', 'cli', 'dist', 'index.js');

const current = await readFile(target, 'utf8');
if (!current.startsWith(SHEBANG)) {
  await writeFile(target, `${SHEBANG}\n${current}`, 'utf8');
}

if (process.platform !== 'win32') {
  await chmod(target, 0o755);
}
