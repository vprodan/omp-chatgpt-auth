// Browser authorization with a short-lived IPv4 loopback callback and PKCE.
import { createHash, randomBytes } from 'node:crypto';
import type { OAuthLoginCallbacks } from '@oh-my-pi/pi-ai/oauth';
import { exchange, issuer, resource, scope } from './tokens';

const dynamicClient = 'dynamic_agent_client';
const loginTimeout = 300_000;
const random = () => randomBytes(32).toString('base64url');

export interface LoginClient {
  hostId: string;
  clientId?: string;
}

export async function authorize(
  ctrl: OAuthLoginCallbacks,
  saved: LoginClient,
  rememberClient: (id: string) => Promise<void>,
) {
  const deadline = AbortSignal.timeout(loginTimeout);
  const signal = ctrl.signal ? AbortSignal.any([ctrl.signal, deadline]) : deadline;
  signal.throwIfAborted();
  const state = random();
  const nonce = random();
  const verifier = random();
  const callback = Promise.withResolvers<{ code: string; clientId: string }>();
  const abort = () => callback.reject(signal.reason);
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch(request) {
      const url = new URL(request.url);
      const params = url.searchParams;
      const reply = (text: string, status = 400) => new Response(text, {
        status, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
      });
      if (request.method !== 'GET' || url.origin + url.pathname !== redirect ||
          params.getAll('state').length !== 1 || params.get('state') !== state) return reply('Invalid callback.');
      const code = params.get('code');
      const clientId = params.get('client_id') ?? saved.clientId;
      if (params.has('error')) {
        const message = params.get('error') === 'access_denied'
          ? 'ChatGPT authorization was denied. No new session was saved.'
          : 'OpenAI could not authorize this sign-in. Run /login openai-chatgpt to retry.';
        callback.reject(new Error(message));
        return reply(message);
      }
      if (!code?.trim() || params.getAll('code').length !== 1 ||
          params.getAll('client_id').length > 1 || !clientId?.trim() || clientId !== clientId.trim() ||
          clientId === dynamicClient || (saved.clientId && clientId !== saved.clientId)) {
        callback.reject(new Error('Invalid ChatGPT callback. Retry /login openai-chatgpt in the same OMP session.'));
        return reply('Sign-in failed. Return to OMP.');
      }
      callback.resolve({ code, clientId });
      return reply('Authorization received. Return to OMP to finish sign-in.', 200);
    },
  });
  const redirect = `http://127.0.0.1:${server.port}/auth/callback`;
  try {
    const url = new URL(`${issuer}/api/accounts/authorize`);
    url.search = new URLSearchParams({
      client_id: saved.clientId ?? dynamicClient, ext_agent_host_id: saved.hostId,
      response_type: 'code', redirect_uri: redirect, scope, resource, state, nonce,
      code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    }).toString();
    if (!saved.clientId) url.searchParams.set('agent_name_hint', 'OMP ChatGPT Auth');
    signal.addEventListener('abort', abort, { once: true });
    ctrl.onAuth({ url: url.href, instructions: 'Keep OMP open and finish sign-in in your browser within five minutes.' });
    const { code, clientId } = await callback.promise;
    if (!saved.clientId) await rememberClient(clientId);
    const credential = await exchange(clientId, nonce, {
      grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect,
    }, signal);
    signal.throwIfAborted();
    return credential;
  } catch (error) {
    if (deadline.aborted) throw new Error('ChatGPT sign-in timed out. Run /login openai-chatgpt to start again.');
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    await server.stop();
  }
}
