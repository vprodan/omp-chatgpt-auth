// Registration survives /logout. Only OMP's OAuth store holds session credentials.
import { createHash, randomUUID } from 'node:crypto';
import { rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { OAuthLoginCallbacks } from '@oh-my-pi/pi-ai/oauth';
import { withFileLock } from '@oh-my-pi/pi-utils';
import { authorize, type LoginClient } from './login';

export interface Registration extends LoginClient {
  accountHash?: string;
}

export class RegistrationStore {
  readonly #path: string;

  constructor(profile: string) {
    this.#path = join(profile, 'omp-chatgpt-auth.json');
  }

  async read(): Promise<Registration | undefined> {
    const file = Bun.file(this.#path);
    if (!await file.exists()) return;
    const value = await file.json();
    if (typeof value?.hostId !== 'string' || !value.hostId ||
        (value.clientId !== undefined && (typeof value.clientId !== 'string' || !value.clientId)) ||
        (value.accountHash !== undefined && typeof value.accountHash !== 'string')) {
      throw new Error('Invalid ChatGPT registration in omp-chatgpt-auth.json.');
    }
    return value;
  }

  async #save({ hostId, clientId, accountHash }: Registration) {
    const temp = this.#path + '.tmp';
    await writeFile(temp, JSON.stringify({ hostId, clientId, accountHash }), { mode: 0o600 });
    await rename(temp, this.#path);
  }

  async login(ctrl: OAuthLoginCallbacks) {
    return withFileLock(this.#path, async () => {
      const saved = await this.read();
      const registration = saved ?? { hostId: `urn:uuid:${randomUUID()}` };
      if (!saved) await this.#save(registration);
      const credential = await authorize(ctrl, registration, clientId =>
        this.#save({ ...registration, clientId }));
      const accountHash = createHash('sha256').update(credential.accountId).digest('hex');
      if (saved?.accountHash && saved.accountHash !== accountHash) {
        throw new Error('ChatGPT account changed. Sign in with the original account for this OMP profile.');
      }
      await this.#save({ hostId: registration.hostId, clientId: credential.clientId, accountHash });
      return credential;
    }, { signal: ctrl.signal });
  }
}
