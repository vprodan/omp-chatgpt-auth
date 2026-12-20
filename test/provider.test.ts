import { expect, spyOn, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Api, AuthStorage } from '@oh-my-pi/pi-ai';
import { buildModel } from '@oh-my-pi/pi-catalog/build';
import { registerOAuthProvider, unregisterOAuthProvider } from '@oh-my-pi/pi-ai/oauth';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { RegistrationStore } from '../src/registration';
import { watchLogout } from '../src/logout';
import { discoverModels } from '../src/models';
import { responses } from '../src/responses';
import { issuer, provider, refreshToken, resource, scope } from '../src/tokens';

test('loopback login, native OMP persistence and rotation, stateless Responses and local sign-out', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'omp-chatgpt-'));
  const store = new RegistrationStore(profile);
  const db = join(profile, 'agent.db');
  let auth = await AuthStorage.create(db);
  registerOAuthProvider({ id: provider, name: 'ChatGPT Direct', login: ctrl => store.login(ctrl), refreshToken });
  let revoked = 0;
  let subject = 'account';
  let nonceOverride: string | undefined;
  let { publicKey, privateKey: signingKey } = await generateKeyPair('RS256');
  const key = await exportJWK(publicKey);
  const browser = fetch;
  let authorization: URLSearchParams;
  let rotations = 0;
  let request: RequestInit | undefined;
  const http: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> } = globalThis;
  const network = spyOn(http, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === `${issuer}/.well-known/jwks.json`) return Response.json({ keys: [{ ...key, kid: 'test' }] });
    if (url === `${issuer}/api/accounts/oauth/token`) {
      const form = init!.body as URLSearchParams;
      expect(init!.redirect).toBe('error');
      expect(form.get('client_id')).toBe('client');
      if (form.has('refresh_token')) {
        expect(form.get('refresh_token')).toBe('first-refresh');
        rotations++;
        return Response.json({ access_token: 'second-access', refresh_token: 'second-refresh', expires_in: 3600 });
      }
      expect(createHash('sha256').update(form.get('code_verifier')!).digest('base64url')).toBe(authorization.get('code_challenge')!);
      const token = await new SignJWT({ nonce: nonceOverride ?? authorization.get('nonce'), email: 'test@example.org' }).setProtectedHeader({ alg: 'RS256', kid: 'test' })
        .setIssuer(issuer).setAudience('client').setSubject(subject).setExpirationTime('5m').sign(signingKey);
      return Response.json({ access_token: 'first-access', refresh_token: 'first-refresh', id_token: token,
        token_type: 'Bearer', expires_in: 10, scope });
    }
    if (url === `${resource}/models`) {
      expect(init?.redirect).toBe('error');
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer second-access');
      return Response.json({ models: [
        { visibility: 'list', slug: 'gpt-6.2-sol', display_name: 'GPT-6.2 Sol' },
        { visibility: 'hide', slug: 'hidden' },
        { visibility: 'list', slug: 'test-model', display_name: 'Test', context_window: 50000, max_output_tokens: 1234 },
      ] });
    }
    if (url === `${resource}/responses`) {
      request = init;
      const events = [
        { type: 'response.output_item.added', item: { type: 'message', id: 'm', role: 'assistant', content: [] }, output_index: 0 },
        { type: 'response.content_part.added', part: { type: 'output_text', text: '' }, output_index: 0, content_index: 0 },
        { type: 'response.output_text.delta', delta: 'hello', output_index: 0, content_index: 0 },
        { type: 'response.output_item.done', item: { type: 'message', id: 'm', role: 'assistant', content: [{ type: 'output_text', text: 'hello' }] }, output_index: 0 },
        { type: 'response.completed', response: { id: 'r', status: 'completed', usage: { input_tokens: 2, output_tokens: 1 } } },
      ];
      return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), {
        headers: { 'content-type': 'text/event-stream' },
      });
    }
    if (url === `${issuer}/.well-known/openid-configuration`) {
      return Response.json({ issuer, revocation_endpoint: `${issuer}/revoke` });
    }
    if (url === `${issuer}/revoke`) {
      revoked++;
      expect((init!.body as URLSearchParams).get('token')).toBe('second-refresh');
      return new Response();
    }
    throw new Error(`Unexpected destination: ${url}`);
  });
  try {
    const launch = Promise.withResolvers<string>();
    const login = auth.oauth.login(provider, { onAuth: info => launch.resolve(info.url), onPrompt: async () => '' });
    authorization = new URL(await launch.promise).searchParams;
    const callback = new URL(authorization.get('redirect_uri')!);
    callback.search = new URLSearchParams({ state: 'wrong', code: 'code', client_id: 'client' }).toString();
    expect((await browser(callback)).status).toBe(400);
    callback.searchParams.set('state', authorization.get('state')!);
    expect((await browser(callback)).status).toBe(200);
    await login;
    auth.close();
    auth = await AuthStorage.create(db);
    await auth.credentials.reload();
    const [row] = auth.credentials.list(provider);
    expect(row.credential).toMatchObject({
      type: 'oauth', clientId: 'client', scope, email: 'test@example.org', accountId: 'account',
    });
    const registration = await Bun.file(join(profile, 'omp-chatgpt-auth.json')).json();
    expect(registration).toEqual({ hostId: authorization.get('ext_agent_host_id'), clientId: 'client',
      accountHash: createHash('sha256').update('account').digest('hex') });
    const notifications: string[] = [];
    const stop = watchLogout(auth, message => notifications.push(message));
    expect(await Promise.all([auth.keys.get(provider), auth.keys.get(provider)])).toEqual(['second-access', 'second-access']);
    expect(rotations).toBe(1);
    expect(await discoverModels()).toEqual([]);
    expect(await discoverModels('keychain:legacy')).toEqual([]);
    const models = await discoverModels(await auth.keys.peek(provider));
    expect(models.map(m => m.id)).toEqual(['gpt-6.2-sol', 'test-model']);
    expect(models[0].input).toContain('image');
    expect(models[1]).toMatchObject({ name: 'Test (ChatGPT)', contextWindow: 50000, maxTokens: 1234 });
    const selected = buildModel<Api>({ ...models[0], api: 'omp-chatgpt-direct', provider: 'openai-chatgpt', baseUrl: resource });
    const result = await responses(selected, { messages: [{ role: 'user', content: 'hi', timestamp: 1 }] }, {
      apiKey: async () => auth.keys.get(provider), onPayload: body => ({ ...body as object, store: true, temperature: 1, previous_response_id: 'old' }),
    }).result();
    expect(result.errorMessage).toBeUndefined();
    expect(result.content[0]).toMatchObject({ type: 'text', text: 'hello' });
    expect(request?.redirect).toBe('error');
    expect(new Headers(request?.headers).get('authorization')).toBe('Bearer second-access');
    const body = JSON.parse(String(request?.body));
    expect(body).toMatchObject({ store: false, stream: true, model: 'gpt-6.2-sol' });
    expect(body.previous_response_id).toBeUndefined();
    expect(body.temperature).toBeUndefined();
    const other = await responses({ ...selected, id: models[1].id }, { messages: [] }, { apiKey: await auth.keys.get(provider) }).result();
    expect(other.errorMessage).toBeUndefined();
    expect(JSON.parse(String(request?.body)).model).toBe('test-model');
    // Returning sign-ins without a client_id must still verify identity and nonce.
    async function retryLogin() {
      const next = Promise.withResolvers<string>();
      const attempt = store.login({ onAuth: info => next.resolve(info.url), onPrompt: async () => '' });
      authorization = new URL(await next.promise).searchParams;
      const back = new URL(authorization.get('redirect_uri')!);
      back.search = new URLSearchParams({ state: authorization.get('state')!, code: 'code' }).toString();
      return Promise.all([attempt, browser(back)]);
    }
    subject = 'different';
    await expect(retryLogin()).rejects.toThrow('account changed');
    subject = 'account';
    nonceOverride = 'not-this-session';
    await expect(retryLogin()).rejects.toThrow('did not match');
    nonceOverride = undefined;
    signingKey = (await generateKeyPair('RS256')).privateKey;
    await expect(retryLogin()).rejects.toThrow(/signature verification/i);
    expect(await auth.keys.get(provider)).toBe('second-access');

    await auth.credentials.upsert('unrelated', { type: 'api_key', key: 'other' });
    await auth.credentials.remove('unrelated');
    expect(revoked).toBe(0);
    expect((await auth.oauth.signOut(provider, row.id)).removed).toBe(true);
    await stop();
    expect(notifications).toEqual(['ChatGPT session revoked. Registration retained for the next sign-in.']);
    expect(revoked).toBe(1);
    expect(auth.credentials.has(provider)).toBeFalse();
    expect(await store.read()).toEqual(registration);
  } finally {
    auth.close();
    unregisterOAuthProvider(provider);
    network.mockRestore();
    await rm(profile, { recursive: true });
  }
});
