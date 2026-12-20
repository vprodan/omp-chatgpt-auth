// Account actions read OMP's native credential metadata without displaying token values.
import type { OAuthCredentials } from '@oh-my-pi/pi-ai/oauth';
import type { ExtensionAPI } from '@oh-my-pi/pi-coding-agent';
import { openPath } from '@oh-my-pi/pi-coding-agent/utils/open';
import type { Registration, RegistrationStore } from './registration';
import { provider } from './tokens';

function formatStatus(registration: Registration, credential?: OAuthCredentials) {
  const lines = [
    'ChatGPT Direct · OAuth',
    `Client ID  ${registration.clientId}`,
    `Host ID  ${registration.hostId}`,
  ];
  if (credential) {
    lines.push('Signed in through OMP.',
      `Account  ${credential.email ?? credential.accountId}`,
      `Access token expires  ${new Date(credential.expires).toLocaleString()}`,
      `Scopes at sign-in  ${credential.scope ?? 'Unknown'}`);
  } else {
    lines.push(registration.accountHash ? 'Signed out.' : 'Sign-in incomplete.', 'Run /login openai-chatgpt to reconnect.');
  }
  return lines.join('\n');
}

export function registerCommands(
  pi: Pick<ExtensionAPI, 'registerCommand'>,
  registration: Pick<RegistrationStore, 'read'>,
  openBrowser = openPath,
) {
  pi.registerCommand('chatgpt-status', {
    description: 'Show the ChatGPT registration, plan permissions and token expiry',
    async handler(_, ctx) {
      const saved = await registration.read();
      if (!saved?.clientId) {
        ctx.ui.notify('No ChatGPT registration saved. Run /login openai-chatgpt.', 'info');
        return;
      }
      const rows = ctx.modelRegistry.authStorage.credentials.list(provider);
      const credential = rows.map(row => row.credential).find(item => item.type === 'oauth');
      ctx.ui.notify(formatStatus(saved, credential), 'info');
    },
  });
  pi.registerCommand('chatgpt-manage', {
    description: 'Open this OMP registration in ChatGPT settings',
    async handler(_, ctx) {
      const saved = await registration.read();
      if (!saved?.clientId) {
        ctx.ui.notify('No ChatGPT registration saved. Run /login openai-chatgpt.', 'warning');
        return;
      }
      const url = new URL('https://chatgpt.com/settings/security?view=linked-apps');
      url.searchParams.set('client_id', saved.clientId);
      openBrowser(url.href);
    },
  });
  pi.registerCommand('chatgpt-reauthorize', {
    description: 'Request ChatGPT plan consent again for the saved registration',
    async handler(_, ctx) {
      const saved = await registration.read();
      if (!saved?.clientId) {
        ctx.ui.notify('No ChatGPT registration saved. Run /login openai-chatgpt first.', 'warning');
        return;
      }
      await ctx.modelRegistry.authStorage.oauth.login(provider, {
        onAuth(info) {
          const url = new URL(info.url);
          if (url.searchParams.get('client_id') !== saved.clientId) throw new Error('ChatGPT registration changed.');
          url.searchParams.set('prompt', 'consent');
          openBrowser(url.href);
          ctx.ui.notify('Review ChatGPT plan access in your browser within five minutes.', 'info');
        },
        onPrompt: async () => '',
      });
      await ctx.modelRegistry.refreshProvider(provider, 'online');
      ctx.ui.notify('ChatGPT plan access granted. OMP saved the OAuth credentials.', 'info');
    },
  });
}
