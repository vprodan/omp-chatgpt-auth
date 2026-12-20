import { expect, mock, test } from 'bun:test';
import type { OAuthLoginCallbacks } from '@oh-my-pi/pi-ai/oauth';
import type { ExtensionAPI, ExtensionCommandContext } from '@oh-my-pi/pi-coding-agent';
import { registerCommands } from '../src/commands';
import type { RegistrationStore } from '../src/registration';

test('account commands use the saved client, request explicit consent and refresh the provider', async () => {
  const commands = new Map<string, Parameters<ExtensionAPI['registerCommand']>[1]>();
  const pi: Pick<ExtensionAPI, 'registerCommand'> = {
    registerCommand: (name, options) => commands.set(name, options),
  };
  const status = mock<RegistrationStore['read']>(async () => undefined);
  const notices: string[] = [];
  const refreshed: string[] = [];
  const ctx = {
    ui: { notify: (message: string) => notices.push(message) },
    modelRegistry: {
      authStorage: {
        credentials: { list: () => [{ credential: {
          type: 'oauth', accountId: 'verified', email: 'account@example.org', access: 'private-access',
          scope: 'chatgpt.tokens.use.direct', expires: Date.now() + 3600000, refresh: 'private-refresh',
        } }] },
        oauth: { login: async (provider: string, ctrl: OAuthLoginCallbacks) => {
          expect(provider).toBe('openai-chatgpt');
          ctrl.onAuth({ url: 'https://auth.openai.com/api/accounts/authorize?client_id=client&state=test' });
        } },
      },
      refreshProvider: async (provider: string) => refreshed.push(provider),
    },
  } as unknown as ExtensionCommandContext;
  const launch = mock((_url: string) => {});
  const run = (name: string) => commands.get('chatgpt-' + name)!.handler('', ctx);
  registerCommands(pi, { read: status }, launch);
  await run('reauthorize');
  expect(notices.pop()).toContain('/login');
  expect(launch).not.toHaveBeenCalled();
  status.mockResolvedValue({ clientId: 'client', hostId: 'host' });
  await run('status');
  expect(notices[0]).toContain('account@example.org');
  expect(notices[0]).toContain('chatgpt.tokens.use.direct');
  expect(notices[0]).not.toContain('private-');
  await run('manage');
  expect(launch).toHaveBeenCalledWith('https://chatgpt.com/settings/security?view=linked-apps&client_id=client');
  await run('reauthorize');
  expect(launch).toHaveBeenCalledWith('https://auth.openai.com/api/accounts/authorize?client_id=client&state=test&prompt=consent');
  expect(refreshed).toEqual(['openai-chatgpt']);
});
