/**
 * Config writing — spec chapter 03 §8.3.
 *
 * Only core owns the config schema of chapter 03 §2.3, so the writers of the CLI (`remote add`,
 * `remote remove`, `remote set-default`) come here instead of carrying a second copy of the
 * document format.
 *
 * Two rules hold the file honest:
 *
 * - the config is validated **first** — an invalid document never reaches the disk, and a
 *   target that does not exist yet is not created by a rejected write;
 * - the document goes to a temporary file in the **same directory** and is renamed over the
 *   target, so a reader sees either the old file or the new one, never a half-written one
 *   (atomic on both hosts).
 */
import { ConfigInvalidError } from '../errors/index.js';

import { fileSystem, pathApi } from './platform.js';
import { validateConfig, type BridgeConfig } from './schema.js';

/** Write the config file atomically — spec chapter 03 §8.3. */
export function writeConfigFile(path: string, config: BridgeConfig): void {
  // §2.3 — the document is checked before anything is written.
  validateConfig(config, path);

  const fs = fileSystem();
  const pathModule = pathApi();
  const directory = pathModule.dirname(path);
  const temporary = pathModule.join(directory, `.${pathModule.basename(path)}.tmp`);
  const text = `${JSON.stringify(config, null, 2)}\n`;

  try {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(temporary, text, 'utf8');
    fs.renameSync(temporary, path);
  } catch (cause) {
    try {
      fs.unlinkSync(temporary);
    } catch {
      // The temp file was never created, or the rename already moved it; nothing to undo.
    }
    throw new ConfigInvalidError(`cannot write the config file: ${path}`, {
      details: {
        path,
        reason: cause instanceof Error ? cause.message : 'the file could not be written',
      },
    });
  }
}
