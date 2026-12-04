/**
 * One call to an LLM through OpenRouter's OpenAI-compatible API. Server-only: the key
 * never reaches the browser. Swap in the `openai` npm package if you prefer:
 * new OpenAI({ baseURL: 'https://openrouter.ai/api/v1', apiKey }).
 */
import { OPENROUTER_API_KEY, OPENROUTER_MODEL } from '$app/env/private';

export interface Message {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

export async function complete(messages: Message[]): Promise<string> {
	if (!OPENROUTER_API_KEY)
		throw new Error('OPENROUTER_API_KEY is not set: see README, "Settings and secrets"');
	const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
		method: 'POST',
		headers: {
			authorization: `Bearer ${OPENROUTER_API_KEY}`,
			'content-type': 'application/json',
			'x-title': 'Charity Tools Hack Day'
		},
		body: JSON.stringify({ model: OPENROUTER_MODEL, messages })
	});
	if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 300)}`);
	const data = (await res.json()) as { choices: { message: { content: string } }[] };
	return data.choices[0]?.message.content ?? '';
}

/**
 * System One models (TypeSafe's Jev) answer typed questions about a `state` with probabilities
 * instead of writing text. OpenRouter serves them at their own endpoint, not chat/completions,
 * with the same key. See https://docs.typesafe.ai/api/system-one.
 */
export type SystemOneQuestion =
	| { type: 'noul'; instructions?: string; criteria?: { true: string; false: string } }
	| { type: 'choice'; instructions?: string; criteria: Record<string, string> }
	| { type: 'score'; instructions?: string; criteria: string[] };

export interface SystemOneRequest {
	model: string;
	/** What every question is about: text, or a JSON object or array. */
	state: string | Record<string, unknown> | unknown[];
	questions: Record<string, SystemOneQuestion>;
}

export type SystemOneAnswer =
	/** `noul` is the probability that the answer is yes, from 0 to 1. */
	| { type: 'noul'; noul: number }
	| { type: 'choice'; choice: string; confidence: number; probabilities: Record<string, number> }
	| {
			type: 'score';
			score: number;
			confidence: number;
			legend: Record<string, string>;
			probabilities: Record<string, number>;
	  };

export interface SystemOneResponse {
	/** The exact build that answered, e.g. typesafe/jev-1.14-20261014. */
	model: string;
	answers: Record<string, SystemOneAnswer>;
	/** `cost` (US dollars) is added by OpenRouter; TypeSafe's own API reports tokens only. */
	usage?: { input_tokens: number; output_tokens: number; cost?: number };
}

export async function systemOne(request: SystemOneRequest): Promise<SystemOneResponse> {
	if (!OPENROUTER_API_KEY)
		throw new Error('OPENROUTER_API_KEY is not set: see README, "Settings and secrets"');
	const res = await fetch('https://openrouter.ai/api/v1/systemone', {
		method: 'POST',
		headers: {
			authorization: `Bearer ${OPENROUTER_API_KEY}`,
			'content-type': 'application/json',
			'x-title': 'Charity Tools Hack Day'
		},
		body: JSON.stringify(request)
	});
	if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 300)}`);
	return (await res.json()) as SystemOneResponse;
}
