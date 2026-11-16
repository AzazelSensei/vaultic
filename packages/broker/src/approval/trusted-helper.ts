import { lstatSync, type Stats } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';

export const TRUSTED_HELPER_PATH = '/usr/local/libexec/vaultic/vaultic-auth-helper';

const ROOT_UID = 0;
const GROUP_OR_OTHER_WRITE = 0o022;

function isRootOwnedAndLocked(stat: Stats): boolean {
  return stat.uid === ROOT_UID && (stat.mode & GROUP_OR_OTHER_WRITE) === 0;
}

function hasTrustedAncestors(path: string): boolean {
  let dir = dirname(path);
  while (true) {
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (!stat?.isDirectory() || !isRootOwnedAndLocked(stat)) return false;
    const parent = dirname(dir);
    if (parent === dir) return true;
    dir = parent;
  }
}

export function isTrustedRootOwnedFile(path: string): boolean {
  if (!isAbsolute(path)) return false;
  try {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat?.isFile() || !isRootOwnedAndLocked(stat)) return false;
    return hasTrustedAncestors(path);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`vaultic: auth helper trust check failed for ${path}: ${message}`);
    return false;
  }
}
