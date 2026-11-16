import { execFile } from 'node:child_process';
import type { ApprovalDecision, ApprovalProvider, ApprovalRequest } from './types.js';
import { isTrustedRootOwnedFile } from './trusted-helper.js';

type ExecFn = (path: string, args: string[]) => Promise<{ exitCode: number }>;
type VerifyHelperFn = (path: string) => boolean;

const defaultExec: ExecFn = (path, args) =>
  new Promise((resolve) => {
    const child = execFile(path, args, () => resolve({ exitCode: child.exitCode ?? 1 }));
  });

export class TouchIdApprover implements ApprovalProvider {
  readonly channel = 'touchid' as const;
  constructor(
    private readonly options: {
      helperPath: string;
      exec?: ExecFn;
      env?: NodeJS.ProcessEnv;
      verifyHelper?: VerifyHelperFn;
    },
  ) {}

  isAvailable(): boolean {
    const env = this.options.env ?? process.env;
    if (env.SSH_CONNECTION || env.SSH_TTY) return false;
    if (this.options.env !== undefined) return true;
    return process.platform === 'darwin' && this.isHelperTrusted();
  }

  private isHelperTrusted(): boolean {
    const verify = this.options.verifyHelper ?? isTrustedRootOwnedFile;
    return verify(this.options.helperPath);
  }

  async requestApproval(req: ApprovalRequest): Promise<ApprovalDecision> {
    if (!this.isHelperTrusted()) return 'denied';
    const exec = this.options.exec ?? defaultExec;
    const { exitCode } = await exec(this.options.helperPath, [`vaultic: ${req.ref} — ${req.reason}`]);
    return exitCode === 0 ? 'approved' : 'denied';
  }
}
