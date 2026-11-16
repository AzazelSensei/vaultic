#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, appendFileSync, mkdirSync, chmodSync, lstatSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve, sep, dirname } from 'node:path';
import { homedir } from 'node:os';

const MIN_TOKEN_LENGTH = 8;
const TOKEN_SPLIT = /[^A-Za-z0-9+/=_\-.~%]+/;
const GENERIC_PATTERNS = [
  /\bsk-ant-[A-Za-z0-9_-]{20,}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
];

const USER_OVERRIDE_MARKER = '#vaultic:allow';
const AUTH_HELPER_PATH = '/usr/local/libexec/vaultic/vaultic-auth-helper';
const ROOT_UID = 0;
const GROUP_OR_OTHER_WRITE = 0o022;
const AUDIT_FILE_NAME = 'audit.jsonl';
const OVERRIDE_TIMEOUT_MS = 8000;
const MAX_DETAIL_LENGTH = 200;
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const AUDIT_ACTION = 'hook_override';
const AUDIT_CHANNEL = 'touchid';
const HIT_FINGERPRINT = 'fingerprint';
const HIT_PATTERN = 'pattern';
const DECISION_APPROVED = 'approved';
const DECISION_DENIED = 'denied';
const DECISION_TIMEOUT = 'timeout';
const TIMEOUT_ERROR_CODE = 'ETIMEDOUT';
const UNKNOWN_TOOL = 'unknown';
const PROTECTED_REASON = 'vaultic: the vaultic config/credential store is off-limits to agents — use vault_ref/vault_run instead';
const HIT_REASONS = {
  [HIT_FINGERPRINT]: 'vaultic: a known secret VALUE was detected in this tool input. Use a vault:// reference or vault_run; never write the raw value.',
  [HIT_PATTERN]: 'vaultic: a secret-shaped string was detected. Store it with `vaultic set` and use a vault:// reference instead of the literal value.',
};
const OVERRIDE_HINT = ` Only if the USER explicitly asked for this exact value to be written may you add ${USER_OVERRIDE_MARKER}; the user must then approve the call with Touch ID. Never add the marker on your own initiative.`;
const OVERRIDE_REJECTED_REASON = `vaultic: ${USER_OVERRIDE_MARKER} override not approved by the user (Touch ID denied, timed out or unavailable). Use a vault:// reference or vault_run instead.`;

function configDir() {
  return process.env.VAULTIC_CONFIG_DIR ?? join(homedir(), '.config', 'vaultic');
}

function emptyStore() {
  return { salt: '', prints: new Set() };
}

function loadStore() {
  const path = join(configDir(), 'fingerprints.json');
  if (!existsSync(path)) return emptyStore();
  try {
    const data = JSON.parse(readFileSync(path, 'utf8'));
    if (typeof data?.salt !== 'string' || !Array.isArray(data?.prints)) throw new Error('unexpected store shape');
    return { salt: data.salt, prints: new Set(data.prints) };
  } catch (err) {
    process.stderr.write(`vaultic-hook: fingerprint store unreadable, skipping fingerprint layer: ${describeError(err)}\n`);
    return emptyStore();
  }
}

function hashWith(salt, value) {
  return createHash('sha256').update(salt + value).digest('hex');
}

function matchesToken(token, store) {
  if (token.length >= MIN_TOKEN_LENGTH && store.prints.has(hashWith(store.salt, token))) return true;
  const eq = token.lastIndexOf('=');
  if (eq === -1) return false;
  const tail = token.slice(eq + 1);
  return tail.length >= MIN_TOKEN_LENGTH && store.prints.has(hashWith(store.salt, tail));
}

function containsFingerprinted(text, store) {
  if (store.prints.size === 0) return false;
  for (const token of text.split(TOKEN_SPLIT)) {
    if (matchesToken(token, store)) return true;
  }
  return false;
}

function protectedDirs() {
  const dirs = [resolve(configDir()), resolve(join(homedir(), '.config', 'vaultic'))];
  return [...new Set(dirs)];
}

function expandPath(p, cwd) {
  if (!p) return undefined;
  let out = p;
  if (out.startsWith('~')) out = join(homedir(), out.slice(1));
  return resolve(cwd ?? process.cwd(), out);
}

function isInProtectedDir(filePath, dirs, cwd) {
  const r = expandPath(filePath, cwd);
  if (!r) return false;
  return dirs.some((d) => r === d || r.startsWith(d + sep));
}

function deny(reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }));
  process.exit(0);
}

function protectedPathReason(toolInput, dirs, cwd) {
  const filePath = toolInput.file_path ?? toolInput.notebook_path;
  if (typeof filePath === 'string' && isInProtectedDir(filePath, dirs, cwd)) return PROTECTED_REASON;
  if (typeof toolInput.command !== 'string') return undefined;
  const cmd = toolInput.command;
  const isHit = dirs.some((d) => cmd.includes(d)) || cmd.includes('.config/vaultic') || cmd.includes('~/.config/vaultic');
  return isHit ? PROTECTED_REASON : undefined;
}

function detectSecretHit(serialized) {
  const store = loadStore();
  if (containsFingerprinted(serialized, store)) return HIT_FINGERPRINT;
  if (GENERIC_PATTERNS.some((pattern) => pattern.test(serialized))) return HIT_PATTERN;
  return undefined;
}

function describeError(err) {
  return err instanceof Error ? err.message : String(err);
}

function writeAudit(event) {
  try {
    const dir = configDir();
    const path = join(dir, AUDIT_FILE_NAME);
    mkdirSync(dir, { recursive: true, mode: DIR_MODE });
    const isNew = !existsSync(path);
    const detail = event.detail.slice(0, MAX_DETAIL_LENGTH);
    appendFileSync(path, `${JSON.stringify({ ts: new Date().toISOString(), ...event, detail })}\n`);
    if (isNew) chmodSync(path, FILE_MODE);
  } catch (err) {
    process.stderr.write(`vaultic-hook: audit write failed: ${describeError(err)}\n`);
  }
}

function isRootOwnedAndLocked(stat) {
  return stat.uid === ROOT_UID && (stat.mode & GROUP_OR_OTHER_WRITE) === 0;
}

function hasTrustedAncestors(path) {
  let dir = dirname(path);
  while (true) {
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (!stat?.isDirectory() || !isRootOwnedAndLocked(stat)) return false;
    const parent = dirname(dir);
    if (parent === dir) return true;
    dir = parent;
  }
}

function isTrustedHelper(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile() || !isRootOwnedAndLocked(stat)) return false;
  return hasTrustedAncestors(path);
}

function runAuthHelper(reason) {
  const helper = AUTH_HELPER_PATH;
  if (!isTrustedHelper(helper)) return { decision: DECISION_DENIED, note: 'helper missing or not root-owned' };
  const result = spawnSync(helper, [reason], { stdio: 'ignore', timeout: OVERRIDE_TIMEOUT_MS });
  if (result.error?.code === TIMEOUT_ERROR_CODE) return { decision: DECISION_TIMEOUT, note: 'helper timed out' };
  if (result.error) return { decision: DECISION_DENIED, note: 'helper failed to run' };
  if (result.status === 0) return { decision: DECISION_APPROVED, note: 'helper approved' };
  return { decision: DECISION_DENIED, note: 'helper denied' };
}

function requestOverride(toolName, hitKind) {
  const reason = `vaultic: allow agent ${toolName} call containing a secret (${hitKind} match)`;
  let outcome;
  try {
    outcome = runAuthHelper(reason);
  } catch (err) {
    process.stderr.write(`vaultic-hook: override check failed: ${describeError(err)}\n`);
    outcome = { decision: DECISION_DENIED, note: 'override check error' };
  }
  writeAudit({
    action: AUDIT_ACTION,
    decision: outcome.decision,
    channel: AUDIT_CHANNEL,
    detail: `tool=${toolName} match=${hitKind} ${outcome.note}`,
  });
  return outcome.decision === DECISION_APPROVED;
}

let input;
try {
  input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}

const toolInput = input.tool_input ?? {};
const toolName = typeof input.tool_name === 'string' ? input.tool_name : UNKNOWN_TOOL;
const cwd = typeof input.cwd === 'string' ? input.cwd : undefined;
const protectedReason = protectedPathReason(toolInput, protectedDirs(), cwd);
if (protectedReason) deny(protectedReason);
const serialized = JSON.stringify(toolInput);
const hitKind = detectSecretHit(serialized);
if (!hitKind) process.exit(0);
if (!serialized.includes(USER_OVERRIDE_MARKER)) deny(HIT_REASONS[hitKind] + OVERRIDE_HINT);
if (!requestOverride(toolName, hitKind)) deny(OVERRIDE_REJECTED_REASON);
process.exit(0);
