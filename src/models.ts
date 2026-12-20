// ChatGPT supplies the visible roster. OMP's catalog fills in missing model capabilities.
import { getBundledModel } from '@oh-my-pi/pi-catalog';
import type { ProviderModelConfig } from '@oh-my-pi/pi-coding-agent';
import { resource } from './tokens';

const defaultContext = 128_000;
const defaultOutput = 16_384;

function tokenLimit(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

export function parseModels(data: unknown): ProviderModelConfig[] {
  if (!data || typeof data !== 'object' || !('models' in data) || !Array.isArray(data.models)) {
    throw new Error('Invalid ChatGPT model catalog.');
  }
  const models: ProviderModelConfig[] = [];
  for (const row of data.models) {
    if (row?.visibility !== 'list' || typeof row.slug !== 'string' || !row.slug.trim()) continue;
    const known = getBundledModel('openai', row.slug);
    const input: ProviderModelConfig['input'] = ['text'];
    if (Array.isArray(row.input_modalities) ? row.input_modalities.includes('image') : known?.input.includes('image')) {
      input.push('image');
    }
    const name = typeof row.display_name === 'string' && row.display_name.trim() || row.slug;
    const contextWindow = tokenLimit(row.context_window, known?.contextWindow ?? defaultContext);
    models.push({
      id: row.slug, name: `${name} (ChatGPT)`, input, contextWindow, preferWebsockets: false,
      reasoning: Array.isArray(row.supported_reasoning_levels) ? row.supported_reasoning_levels.length > 0 : known?.reasoning,
      maxTokens: Math.min(contextWindow, tokenLimit(row.max_output_tokens, known?.maxTokens ?? defaultOutput)),
      cost: known?.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
  }
  return models;
}

export async function discoverModels(access?: string) {
  if (!access || access.startsWith('keychain:')) return [];
  const response = await fetch(`${resource}/models`, {
    headers: { Authorization: `Bearer ${access}` }, redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`ChatGPT model discovery failed (${response.status}). Check /chatgpt-status.`);
  return parseModels(await response.json());
}
