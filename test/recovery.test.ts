import { expect, spyOn, test } from 'bun:test';
import { AuthStorage } from '@oh-my-pi/pi-ai';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RegistrationStore } from '../src/registration';
import { watchLogout } from '../src/logout';
import { exchange, issuer, provider, revoke } from '../src/tokens';

test('cancel, interrupted exchange and denial preserve the same registration', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'omp-recovery-'));
  const browser = fetch;
  const network = spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ error: 'invalid_grant' }, { status: 400 }));
  async function begin() {
    const controller = new AbortController();
    const launch = Promise.withResolvers<string>();
    const login = new RegistrationStore(profile).login({
      onAuth: info => launch.resolve(info.url), onPrompt: async () => '', signal: controller.signal,
    });
    const params = new URL(await launch.promise).searchParams;
    const callback = new URL(params.get('redirect_uri')!);
    callback.searchParams.set('state', params.get('state')!);
    return { params, callback, login, controller };
  }
  try {
    const first = await begin();
    first.controller.abort();
    await expect(first.login).rejects.toThrow();
    const second = await begin();
    second.callback.searchParams.set('client_id', 'issued-client');
    second.callback.searchParams.set('code', 'fake-code');
    await expect(Promise.all([second.login, browser(second.callback)])).rejects.toThrow(/login/);
    const third = await begin();
    third.callback.searchParams.set('error', 'access_denied');
    await expect(Promise.all([third.login, browser(third.callback)])).rejects.toThrow(/denied/i);
    expect(second.params.get('ext_agent_host_id')).toBe(first.params.get('ext_agent_host_id'));
    expect(third.params.get('ext_agent_host_id')).toBe(first.params.get('ext_agent_host_id'));
    expect(third.params.get('client_id')).toBe('issued-client');
    expect(third.params.has('prompt')).toBeFalse();
    expect(third.params.has('agent_name_hint')).toBeFalse();
    expect(third.params.get('state')).not.toBe(second.params.get('state'));
    expect(JSON.stringify(await new RegistrationStore(profile).read())).not.toContain('fake-code');
  } finally {
    network.mockRestore();
    await rm(profile, { recursive: true });
  }
});

const credential = {
  type: 'oauth' as const, clientId: 'client', accountId: 'account', nonce: 'nonce',
  access: 'a', refresh: 'r', expires: Date.now() + 3600000,
};

test('missing permissions and a revoked session give different recovery instructions', async () => {
  const network = spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ scope: 'openid email profile offline_access' }))
    .mockResolvedValueOnce(Response.json({ error: 'invalid_grant' }, { status: 400 }));
  try {
    await expect(exchange('client', 'nonce', { grant_type: 'authorization_code' })).rejects.toThrow('/chatgpt-reauthorize');
    await expect(exchange('client', 'nonce', { grant_type: 'refresh_token' }, undefined, credential))
      .rejects.toThrow('expired or revoked. Run /login');
  } finally {
    network.mockRestore();
  }
});

test('retry a temporary revocation failure but stop on a permanent one', async () => {
  const discovery = () => Response.json({ issuer, revocation_endpoint: issuer + '/revoke' });
  const network = spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(discovery())
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response());
  try {
    expect(await revoke('client', 'refresh')).toBeTrue();
    expect(network).toHaveBeenCalledTimes(3);
    network.mockResolvedValueOnce(discovery()).mockResolvedValueOnce(new Response(null, { status: 400 }));
    expect(await revoke('client', 'refresh')).toBeFalse();
    expect(network).toHaveBeenCalledTimes(5);
  } finally {
    network.mockRestore();
  }
});

test('automatic disable and login replacement are distinct from explicit logout', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'omp-logout-'));
  const auth = await AuthStorage.create(join(profile, 'agent.db'));
  const network = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
  const backoff = spyOn(Bun, 'sleep').mockResolvedValue(undefined);
  const notices: string[] = [];
  const watch = () => watchLogout(auth, message => notices.push(message));
  try {
    const [first] = await auth.credentials.upsert(provider, credential);
    const stop = watch();
    await auth.credentials.disable(first.id, 'automatic disable');
    await stop();
    expect(network).not.toHaveBeenCalled();

    const [next] = await auth.credentials.upsert(provider, credential);
    const stopNext = watch();
    const listDisabled = auth.credentials.listDisabled.bind(auth.credentials);
    const resume = Promise.withResolvers<void>();
    const delayed = spyOn(auth.credentials, 'listDisabled').mockImplementation(async id => {
      await resume.promise;
      return listDisabled(id);
    });
    await auth.oauth.signOut(provider, next.id);
    const [restored] = await auth.credentials.upsert(provider, credential);
    resume.resolve();
    await stopNext();
    delayed.mockRestore();
    expect(network).not.toHaveBeenCalled();
    expect(notices).toEqual([]);

    const stopRestored = watch();
    await auth.oauth.signOut(provider, restored.id);
    await stopRestored();
    expect(auth.credentials.has(provider)).toBeFalse();
    expect(network).toHaveBeenCalledTimes(3);
    expect(backoff.mock.calls).toEqual([[250], [1000]]);
    expect(notices[0]).toContain('unconfirmed');
  } finally {
    backoff.mockRestore();
    network.mockRestore();
    auth.close();
    await rm(profile, { recursive: true });
  }
});
