// OMP 19.8 calls signOut only for built-ins. Capture the old refresh token before the row disappears.
import type { AuthStorage } from '@oh-my-pi/pi-ai';
import { isChatGPTCredential, provider, revoke } from './tokens';

export function watchLogout(auth: AuthStorage, notify: (message: string, level: 'warning' | 'info') => void) {
  function current() {
    for (const { id, credential } of auth.credentials.list(provider)) {
      if (credential.type === 'oauth' && isChatGPTCredential(credential)) {
        return { id, clientId: credential.clientId, refresh: credential.refresh };
      }
    }
  }

  const unconfirmed = () => notify('Remote revocation unconfirmed. Check /chatgpt-manage.', 'warning');
  let active = current();
  let pending = Promise.resolve();
  const unsubscribe = auth.credentials.onGeneration(() => {
    const previous = active;
    active = current();
    if (!previous || active) return;
    pending = pending.then(async () => {
      const disabled = await auth.credentials.listDisabled(provider);
      if (!disabled.some(row => row.id === previous.id && row.cause === 'deleted by user')) return;
      if (current()) return;
      if (await revoke(previous.clientId, previous.refresh)) {
        notify('ChatGPT session revoked. Registration retained for the next sign-in.', 'info');
      } else {
        unconfirmed();
      }
    }).catch(unconfirmed);
  });
  return async () => {
    unsubscribe();
    await pending;
  };
}
