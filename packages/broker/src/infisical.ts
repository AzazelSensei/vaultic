import { InfisicalSDK, SecretType } from '@infisical/sdk';
import type { VaultRef } from '@vaultic/shared';
import type { SecretMeta, VaultBackend } from './backend.js';
import { resolveProjectId, type VaulticConfig, type VaulticCredentials } from './config.js';

const SECRET_PATH = '/';
const SDK_HTTP_STATUS_PATTERNS = [
  /^\[URL=.*?\] \[Method=[A-Z]+\] \[StatusCode=(\d{3})\]/,
  /^Request failed with status (\d{3})$/,
];
const NO_HTTP_STATUS = 'no HTTP status';
const WITHHELD_REASON = 'message withheld: the request carried a secret';

type SecretWriteOp = 'create' | 'update';

interface GuardedCall {
  op: string;
  ctx: string;
  hasSecretInRequest?: boolean;
}

interface InfisicalBackendOptions {
  config: VaulticConfig;
  credentials: VaulticCredentials;
  sdkFactory?: (siteUrl: string) => InfisicalSDK;
}

function describeWithoutMessage(cause: unknown): string {
  const name = cause instanceof Error ? cause.name : typeof cause;
  const message = cause instanceof Error ? cause.message : '';
  const status = SDK_HTTP_STATUS_PATTERNS.map((pattern) => pattern.exec(message)?.[1]).find(
    (code) => code !== undefined,
  );
  return `${name}, ${status ? `HTTP ${status}` : NO_HTTP_STATUS} (${WITHHELD_REASON})`;
}

export class InfisicalBackend implements VaultBackend {
  private readonly options: InfisicalBackendOptions;
  private client?: InfisicalSDK;

  constructor(options: InfisicalBackendOptions) {
    this.options = options;
  }

  private async guard<T>(call: GuardedCall, fn: () => Promise<T>): Promise<T> {
    const { op, ctx, hasSecretInRequest = false } = call;
    try {
      return await fn();
    } catch (cause) {
      console.error(
        `vaultic: Infisical SDK ${op} failed for ${ctx}:`,
        hasSecretInRequest ? describeWithoutMessage(cause) : cause,
      );
      throw new Error(`Infisical backend error during ${op} for ${ctx} — see broker stderr for details`);
    }
  }

  private async getClient(): Promise<InfisicalSDK> {
    if (this.client) return this.client;
    const factory = this.options.sdkFactory ?? ((siteUrl: string) => new InfisicalSDK({ siteUrl }));
    const client = factory(this.options.config.siteUrl);
    const { clientId, clientSecret } = this.options.credentials;
    await this.guard({ op: 'login', ctx: this.options.config.siteUrl, hasSecretInRequest: true }, () =>
      client.auth().universalAuth.login({ clientId, clientSecret }),
    );
    this.client = client;
    return client;
  }

  async listSecrets(ref: Pick<VaultRef, 'workspace' | 'project' | 'environment'>): Promise<SecretMeta[]> {
    const projectId = resolveProjectId(this.options.config, ref.workspace, ref.project);
    const client = await this.getClient();
    const result = await this.guard({ op: 'list', ctx: `${projectId}/${ref.environment}` }, () =>
      client.secrets().listSecrets({
        projectId,
        environment: ref.environment,
        secretPath: SECRET_PATH,
        viewSecretValue: false,
        expandSecretReferences: false,
      }),
    );
    return result.secrets.map((s) => ({
      key: s.secretKey,
      environment: ref.environment,
      lastUpdated: s.updatedAt,
    }));
  }

  async getSecretValue(ref: VaultRef): Promise<string> {
    const projectId = resolveProjectId(this.options.config, ref.workspace, ref.project);
    const client = await this.getClient();
    const secret = await this.guard({ op: 'get', ctx: `${projectId}/${ref.environment}` }, () =>
      client.secrets().getSecret({
        projectId,
        environment: ref.environment,
        secretPath: SECRET_PATH,
        secretName: ref.key,
      }),
    );
    return secret.secretValue;
  }

  async hasSecret(ref: VaultRef): Promise<boolean> {
    const secrets = await this.listSecrets(ref);
    return secrets.some((secret) => secret.key === ref.key);
  }

  async setSecret(ref: VaultRef, value: string): Promise<void> {
    await this.writeSecret('create', ref, value);
  }

  async updateSecret(ref: VaultRef, value: string): Promise<void> {
    await this.writeSecret('update', ref, value);
  }

  private async writeSecret(op: SecretWriteOp, ref: VaultRef, value: string): Promise<void> {
    const projectId = resolveProjectId(this.options.config, ref.workspace, ref.project);
    const client = await this.getClient();
    const options = {
      projectId,
      environment: ref.environment,
      secretPath: SECRET_PATH,
      secretValue: value,
      type: SecretType.Shared,
    };
    await this.guard({ op, ctx: `${projectId}/${ref.environment}`, hasSecretInRequest: true }, async () => {
      if (op === 'create') await client.secrets().createSecret(ref.key, options);
      else await client.secrets().updateSecret(ref.key, options);
    });
  }
}
