import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import type { RequestHandler } from './$types';
import {
	listMessages,
	MessageValidationError,
	parseMessage,
	saveMessage
} from '#lib/server/messages.js';

const headers = { 'cache-control': 'no-store' };

function failed(error: unknown): Response {
	if (error instanceof MessageValidationError) {
		return json({ error: error.message }, { status: 400, headers });
	}
	console.error('Message database request failed', error);
	return json({ error: 'Message database request failed' }, { status: 500, headers });
}

export const POST: RequestHandler = async ({ request }) => {
	const db = env.DB;
	if (!db) return json({ error: 'Message database is unavailable' }, { status: 503, headers });

	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Request body must be valid JSON' }, { status: 400, headers });
	}
	try {
		const result = await saveMessage(db, parseMessage(body));
		return json(result, { status: result.created ? 201 : 200, headers });
	} catch (error) {
		return failed(error);
	}
};

export const GET: RequestHandler = async ({ url }) => {
	const db = env.DB;
	if (!db) return json({ error: 'Message database is unavailable' }, { status: 503, headers });

	try {
		return json(await listMessages(db, url.searchParams), { headers });
	} catch (error) {
		return failed(error);
	}
};
