// Single-account ChatGPT provider. OMP owns OAuth storage, locking and token refresh.
import type { ExtensionAPI } from '@oh-my-pi/pi-coding-agent';
import { getAgentDir } from '@oh-my-pi/pi-utils';
import { registerCommands } from './commands';
import { watchLogout } from './logout';
import { discoverModels } from './models';
import { RegistrationStore } from './registration';
import { responses } from './responses';
import { provider, refreshToken, resource } from './tokens';

export default function register(pi: ExtensionAPI) {
  const registration = new RegistrationStore(getAgentDir());
  pi.registerProvider(provider, {
    baseUrl: resource,
    api: 'omp-chatgpt-direct',
    oauth: {
      name: 'OpenAI (ChatGPT Direct · OAuth)',
      login: ctrl => registration.login(ctrl),
      refreshToken,
    },
    fetchDynamicModels: discoverModels,
    streamSimple: responses,
  });
  registerCommands(pi, registration);
  let stop: (() => Promise<void>) | undefined;
  pi.on('session_start', async (_, ctx) => {
    await stop?.();
    const auth = ctx.modelRegistry.authStorage;
    stop = watchLogout(auth, (message, level) => ctx.ui.notify(message, level));
    // OMP discovery only peeks at unexpired keys. Refresh a stale login through its normal resolver.
    const expired = auth.credentials.list(provider).some(({ credential }) =>
      credential.type === 'oauth' && credential.expires <= Date.now());
    if (expired && await auth.keys.get(provider)) await ctx.modelRegistry.refreshProvider(provider, 'online');
  });
  pi.on('session_shutdown', async () => {
    await stop?.();
    stop = undefined;
  });
}
