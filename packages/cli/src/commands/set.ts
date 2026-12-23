import type { Command } from 'commander';
import {
  InfisicalBackend,
  safeFingerprint,
  AuditLog,
  loadConfig,
  loadCredentials,
  configDir,
  fingerprintPath,
} from 'vaultic-broker';
import { parseVaultRef, formatVaultRef, FingerprintStore, type VaultRef } from '@vaultic/shared';
import { promptHidden } from './login.js';

const AUDIT_FILE = 'audit.jsonl';
const SET_PROMPT = 'Secret value: ';
const OVERWRITE_PROMPT = 'Secret already exists and will be overwritten. New value (Ctrl-C to cancel): ';

export type SetOutcome = 'created' | 'updated';

const OUTCOME_LABEL: Record<SetOutcome, string> = { created: 'Set', updated: 'Updated' };
const OUTCOME_AUDIT_ACTION = { created: 'set', updated: 'update' } as const;

interface InlineValueArgs {
  extraArgs: string[];
  value: string | undefined;
}

export function assertNoInlineValue(args: InlineValueArgs): void {
  if (args.extraArgs.length > 0 || args.value !== undefined) {
    throw new Error('Refusing to set: never pass a secret value via argv — value must be entered at the hidden prompt');
  }
}

interface SetDeps {
  backend: {
    hasSecret(ref: VaultRef): Promise<boolean>;
    setSecret(ref: VaultRef, value: string): Promise<void>;
    updateSecret(ref: VaultRef, value: string): Promise<void>;
  };
  fingerprint: (value: string) => void;
  audit: { record(event: { action: 'set' | 'update'; ref: string }): void };
}

interface RunSetInput {
  ref: string;
  prompt: (label: string) => Promise<string>;
  deps: SetDeps | undefined;
  isInteractive?: boolean;
  canOverwrite?: boolean;
}

interface OverwriteGate {
  ref: string;
  isInteractive: boolean;
  canOverwrite: boolean;
}

function assertOverwriteAllowed({ ref, isInteractive, canOverwrite }: OverwriteGate): void {
  if (isInteractive || canOverwrite) return;
  throw new Error(
    `Refusing to overwrite existing secret ${ref} from non-interactive input — run it in a terminal or pass --overwrite`,
  );
}

function assertReplacementValue(ref: string, value: string): void {
  if (value.trim().length > 0) return;
  throw new Error(`Refusing to overwrite existing secret ${ref} with an empty or whitespace-only value`);
}

export async function runSet(input: RunSetInput): Promise<SetOutcome | undefined> {
  const { ref, prompt, deps, isInteractive = false, canOverwrite = false } = input;
  const parsed = parseVaultRef(ref);
  if (!deps) return undefined;
  const formatted = formatVaultRef(parsed);
  const isExisting = await deps.backend.hasSecret(parsed);
  if (isExisting) assertOverwriteAllowed({ ref: formatted, isInteractive, canOverwrite });
  const value = await prompt(isExisting ? OVERWRITE_PROMPT : SET_PROMPT);
  if (isExisting) assertReplacementValue(formatted, value);
  if (isExisting) await deps.backend.updateSecret(parsed, value);
  else await deps.backend.setSecret(parsed, value);
  const outcome: SetOutcome = isExisting ? 'updated' : 'created';
  deps.fingerprint(value);
  deps.audit.record({ action: OUTCOME_AUDIT_ACTION[outcome], ref: formatted });
  return outcome;
}

export function registerSet(program: Command): void {
  program
    .command('set')
    .description('Create a secret or replace its value in the vault (value via hidden prompt, never argv)')
    .argument('<ref>', 'vault reference, e.g. vault://acme/web/prod/OPENAI_API_KEY')
    .argument('[extra...]', 'reserved — passing a value here is rejected')
    .option('--value <value>', 'rejected — values must be entered at the hidden prompt')
    .option('--overwrite', 'allow replacing an existing secret when the value is piped in (not needed in a terminal)')
    .action(async (ref: string, extra: string[], opts: { value?: string; overwrite?: boolean }) => {
      assertNoInlineValue({ extraArgs: extra, value: opts.value });
      const store = new FingerprintStore(fingerprintPath());
      const deps: SetDeps = {
        backend: new InfisicalBackend({ config: loadConfig(), credentials: loadCredentials() }),
        fingerprint: (value: string) => safeFingerprint(store, value),
        audit: new AuditLog(`${configDir()}/${AUDIT_FILE}`),
      };
      const outcome = await runSet({
        ref,
        prompt: promptHidden,
        deps,
        isInteractive: process.stdin.isTTY === true,
        canOverwrite: opts.overwrite === true,
      });
      if (outcome) process.stdout.write(`${OUTCOME_LABEL[outcome]} ${ref}\n`);
    });
}
