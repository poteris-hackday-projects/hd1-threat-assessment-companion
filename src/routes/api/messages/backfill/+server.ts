import { json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import type { RequestHandler } from './$types';
import { backfillMessages } from '#lib/server/messages.js';

const headers = { 'cache-control': 'no-store' };

export const POST: RequestHandler = async () => {
	const db = env.DB;
	if (!db) return json({ error: 'Message database is unavailable' }, { status: 503, headers });

	try {
		return json(await backfillMessages(db), { headers });
	} catch {
		return json({ error: 'Message backfill failed' }, { status: 500, headers });
	}
};
