// Reuse OMP's Responses codec, but attach the bearer only at the final network boundary.
import { type Context, type Model, type SimpleStreamOptions, resolveApiKeyOnce, streamSimple } from '@oh-my-pi/pi-ai';
import { buildModel } from '@oh-my-pi/pi-catalog/build';
import { provider, resource } from './tokens';

const endpoint = `${resource}/responses`;

export function responses(model: Model, context: Context, options?: SimpleStreamOptions) {
  const { id, name, input, reasoning, contextWindow, maxTokens, cost } = model;
  const wire = buildModel({
    id, name, input, reasoning, contextWindow, maxTokens, cost, preferWebsockets: false,
    provider, api: 'openai-responses', baseUrl: resource,
  });
  return streamSimple(wire, context, {
    ...options,
    apiKey: 'omp-oauth',
    preferWebsockets: false,
    storeResponses: false,
    maxHttpAttempts: 1,
    async onPayload(payload, wireModel) {
      const body = await options?.onPayload?.(payload, wireModel) ?? payload;
      if (!body || typeof body !== 'object' || !('model' in body) || body.model !== model.id) {
        throw new Error('Unsupported ChatGPT model.');
      }
      const params = body as Record<string, unknown>;
      if (Array.isArray(params.input) && params.input.some(item => item?.type?.startsWith('compaction'))) {
        throw new Error('ChatGPT does not support native compaction.');
      }
      for (const key of ['previous_response_id', 'conversation', 'context_management', 'max_output_tokens',
        'prompt_cache_retention', 'prompt_cache_options', 'temperature', 'background']) delete params[key];
      params.store = false;
      params.stream = true;
      return params;
    },
    async fetch(input, init) {
      if (String(input) !== endpoint || init?.method !== 'POST') throw new Error('Blocked non-Responses request.');
      const access = await resolveApiKeyOnce(options?.apiKey, options?.signal);
      if (!access || access.startsWith('keychain:')) throw new Error('Run /login openai-chatgpt to connect through OMP.');
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${access}`);
      return fetch(endpoint, { method: 'POST', headers, body: init.body, signal: init.signal, redirect: 'error' });
    },
  });
}
