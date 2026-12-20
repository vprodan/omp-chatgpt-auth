// OpenAI direct subscription grants. Only verified identities can replace a grant.
import type { OAuthCredentials } from '@oh-my-pi/pi-ai/oauth';
import { createRemoteJWKSet, jwtVerify } from 'jose';

export const provider = 'openai-chatgpt';
export const issuer = 'https://auth.openai.com';
export const resource = 'https://api.openai.com/v1';
const required = ['resource.invoke', 'chatgpt.tokens.use.direct'];
export const scope = `openid profile email offline_access ${required.join(' ')}`;
const keys = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
const timeout = 15_000;

// OMP retains provider-specific fields in the OAuth row across refreshes.
export interface ChatGPTCredential extends OAuthCredentials {
  clientId: string;
  accountId: string;
  nonce: string;
}

export function isChatGPTCredential(value: OAuthCredentials): value is ChatGPTCredential {
  return typeof value.accountId === 'string' && 'clientId' in value && typeof value.clientId === 'string'
    && 'nonce' in value && typeof value.nonce === 'string';
}

function field(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Invalid OpenAI token response.');
  return value;
}

export async function exchange(
  clientId: string,
  nonce: string,
  request: Record<string, string>,
  signal?: AbortSignal,
  prior?: ChatGPTCredential,
): Promise<ChatGPTCredential> {
  const deadline = AbortSignal.timeout(timeout);
  const response = await fetch(`${issuer}/api/accounts/oauth/token`, {
    method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    body: new URLSearchParams({ client_id: clientId, resource, ...request }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (body?.error === 'invalid_grant') {
      const reason = prior ? 'ChatGPT session expired or revoked.' : 'ChatGPT sign-in code expired or was already used.';
      throw new Error(`${reason} Run /login openai-chatgpt.`);
    }
    throw new Error(`OpenAI token request failed (${response.status}). Run /login openai-chatgpt.`);
  }
  const data = await response.json();
  const granted = field(prior && data.scope === undefined ? prior.scope : data.scope);
  const scopes = granted.split(/\s+/);
  if (!required.every(s => scopes.includes(s))) {
    throw new Error('ChatGPT plan access is missing. Run /chatgpt-reauthorize to request it.');
  }
  if ((!prior || data.token_type !== undefined) && field(data.token_type).toLowerCase() !== 'bearer') {
    throw new Error('Expected an OpenAI bearer token.');
  }
  if (typeof data.expires_in !== 'number' || !Number.isFinite(data.expires_in * 1000) || data.expires_in <= 0) {
    throw new Error('Invalid OpenAI token lifetime.');
  }
  const grant = {
    access: field(data.access_token),
    refresh: prior && data.refresh_token === undefined ? prior.refresh : field(data.refresh_token),
    expires: Date.now() + data.expires_in * 1000,
    clientId, nonce, scope: granted, email: prior?.email,
  };
  if (prior && data.id_token === undefined) return { ...grant, accountId: prior.accountId };
  const { payload } = await jwtVerify(field(data.id_token), keys, {
    issuer, audience: clientId, algorithms: ['RS256'], requiredClaims: ['sub', 'exp'],
  });
  if ((Array.isArray(payload.aud) && payload.aud.length !== 1) ||
      (payload.azp !== undefined && payload.azp !== clientId) ||
      ((!prior || payload.nonce !== undefined) && payload.nonce !== nonce)) {
    throw new Error('ChatGPT ID token did not match this authorization.');
  }
  if (typeof payload.email === 'string') grant.email = payload.email;
  const accountId = field(payload.sub);
  if (prior && accountId !== prior.accountId) throw new Error('ChatGPT account changed during refresh.');
  return { ...grant, accountId };
}

export async function refreshToken(current: OAuthCredentials, signal?: AbortSignal) {
  if (!isChatGPTCredential(current)) throw new Error('Missing ChatGPT client metadata. Run /login openai-chatgpt.');
  return exchange(current.clientId, current.nonce, {
    grant_type: 'refresh_token', refresh_token: current.refresh,
  }, signal, current);
}

// Retry only transport errors and server failures, while the refresh token is still available.
async function revocationRequest(url: URL, body?: URLSearchParams) {
  for (const delay of [0, 250, 1000]) {
    if (delay) await Bun.sleep(delay);
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET', body, redirect: 'error', signal: AbortSignal.timeout(5000),
    }).catch(() => undefined);
    if (response && response.status < 500) return response;
  }
}

export async function revoke(clientId: string, refresh: string) {
  const discovery = await revocationRequest(new URL('/.well-known/openid-configuration', issuer));
  if (!discovery?.ok) return false;
  const metadata = await discovery.json();
  const url = new URL(metadata.revocation_endpoint);
  if (metadata.issuer !== issuer || url.origin !== issuer || url.username || url.password || url.hash) return false;
  const response = await revocationRequest(url, new URLSearchParams({
    client_id: clientId, token: refresh, token_type_hint: 'refresh_token',
  }));
  return response?.status === 200;
}
