import { MESSAGES_API_URL, MESSAGE_RECIPIENT, SITE_URL } from '$app/env/private';
import type { PageServerLoad } from './$types';

/** One row of the table, mapped from the Messages API (`GET /api/messages`). */
export type UiMessage = {
	id: string;
	score: number;
	timeSent: string;
	source: string;
	sourceUrl: string | null;
	reasons: string[];
	message: string;
};

type ApiMessage = {
	id: string;
	time_sent: string;
	source_type: string | null;
	source_url: string | null;
	message_text: string | null;
	severity: number;
	tags: string;
};

// Fetch everything (the "All" date filter shows it all); the API caps pages at 100 rows,
// so follow next_cursor up to a sane bound.
const MAX_PAGES = 20;
const FETCH_FROM = new Date('2000-01-01T00:00:00.000Z');

function toUiMessage(message: ApiMessage): UiMessage {
	return {
		id: message.id,
		score: message.severity,
		timeSent: message.time_sent,
		source: (message.source_type ?? 'unknown').toLowerCase(),
		sourceUrl: message.source_url,
		reasons: message.tags
			.split(',')
			.map((tag) => tag.trim())
			.filter(Boolean),
		message: message.message_text ?? ''
	};
}

type FetchResult = { messages: UiMessage[]; error: string | null };

async function fetchAll(
	fetch: typeof globalThis.fetch,
	base: string,
	params: URLSearchParams
): Promise<FetchResult> {
	const messages: UiMessage[] = [];
	let cursor: string | undefined;
	for (let page = 0; page < MAX_PAGES; page++) {
		const pageParams = new URLSearchParams(params);
		if (cursor) pageParams.set('cursor', cursor);
		let res: Response;
		try {
			res = await fetch(`${base}/api/messages?${pageParams}`);
		} catch (error) {
			return { messages, error: `unreachable (${(error as Error).message})` };
		}
		if (!res.ok) {
			// Error bodies are API validation messages, not message content — safe to surface.
			return { messages, error: `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` };
		}
		const body = (await res.json()) as { messages?: ApiMessage[]; next_cursor?: string };
		messages.push(...(body.messages ?? []).map(toUiMessage));
		if (!body.next_cursor) return { messages, error: null };
		cursor = body.next_cursor;
	}
	return { messages, error: `gave up after ${MAX_PAGES} pages` };
}

export const load: PageServerLoad = async ({ fetch, url }) => {
	const to = new Date();
	const from = FETCH_FROM;
	const params = new URLSearchParams({
		message_recipient: MESSAGE_RECIPIENT,
		from: from.toISOString(),
		to: to.toISOString(),
		limit: '100'
	});

	// MESSAGES_API_URL (e.g. the deployed Worker) wins when set — that lets local preview read
	// the prod API. Otherwise same-origin (works in `pnpm preview` and in production), then
	// SITE_URL (covers `pnpm dev`, where the API only exists on the preview Worker at 8787).
	const bases = [
		...new Set(
			[MESSAGES_API_URL, url.origin, SITE_URL]
				.filter((b): b is string => Boolean(b))
				.map((b) => b.replace(/\/+$/, '').replace(/\/api\/messages$/, ''))
		)
	];
	let messages: UiMessage[] = [];
	const errors: string[] = [];
	for (const base of bases) {
		const result = await fetchAll(fetch, base, params);
		if (!result.error) return { messages: result.messages, loadError: null };
		errors.push(`${base}: ${result.error}`);
		messages = result.messages;
	}
	console.error(`Messages API load failed (recipient ${MESSAGE_RECIPIENT}): ${errors.join('; ')}`);
	return { messages, loadError: errors.join('; ') };
};
