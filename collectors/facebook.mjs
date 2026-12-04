import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { DEFAULT_API_BASE_URL, submitMessage } from './client.mjs';

const GRAPH_ORIGIN = 'https://graph.facebook.com';
const REQUEST_TIMEOUT_MS = 30_000;
const ACKNOWLEDGED_POST_LIMIT = 10_000;

class FacebookAccessError extends Error {}

function requiredEnv(name) {
	const value = process.env[name]?.trim();
	if (!value) throw new Error(`Set ${name} before starting the Facebook collector.`);
	return value;
}

function readConfig() {
	const pageId = requiredEnv('FACEBOOK_PAGE_ID');
	if (!/^\d+$/.test(pageId)) throw new Error('FACEBOOK_PAGE_ID must be the numeric Page ID.');

	const version = process.env.FACEBOOK_GRAPH_VERSION?.trim() || 'v26.0';
	if (!/^v\d+\.\d+$/.test(version)) {
		throw new Error('FACEBOOK_GRAPH_VERSION must have the form v26.0.');
	}

	const pollIntervalSeconds = Number(process.env.FACEBOOK_POLL_INTERVAL_SECONDS ?? 60);
	if (
		!Number.isInteger(pollIntervalSeconds) ||
		pollIntervalSeconds < 1 ||
		pollIntervalSeconds > 2_147_483
	) {
		throw new Error('FACEBOOK_POLL_INTERVAL_SECONDS must be a whole number between 1 and 2147483.');
	}

	const firstPage = new URL(`/${version}/${pageId}/tagged`, GRAPH_ORIGIN);
	firstPage.searchParams.set('fields', 'id,created_time,message,permalink_url');
	return {
		firstPage,
		pageAccessToken: requiredEnv('FACEBOOK_PAGE_ACCESS_TOKEN'),
		recipient: requiredEnv('MESSAGE_RECIPIENT'),
		apiBaseUrl: process.env.API_BASE_URL?.trim() || DEFAULT_API_BASE_URL,
		pollIntervalMs: pollIntervalSeconds * 1000
	};
}

async function fetchPage(page, token, signal) {
	const url = new URL(page);
	url.searchParams.set('access_token', token);

	let response;
	try {
		response = await fetch(url, {
			headers: { accept: 'application/json' },
			redirect: 'error',
			signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
		});
	} catch {
		throw new Error('Could not reach Facebook Graph API.');
	}

	const result = await response.json().catch(() => null);
	const code = result?.error?.code;
	if ([10, 102, 190, 200].includes(code) || [401, 403].includes(response.status)) {
		throw new FacebookAccessError(
			`Facebook Graph API denied access (HTTP ${response.status}). Check the Page access token and permissions.`
		);
	}
	if (!response.ok || result?.error) {
		const graphCode = Number.isInteger(code) ? `, code ${code}` : '';
		throw new Error(`Facebook Graph API request failed (HTTP ${response.status}${graphCode}).`);
	}
	if (!Array.isArray(result?.data)) throw new Error('Facebook Graph API returned no post list.');
	return result;
}

function nextPageUrl(next) {
	const url = typeof next === 'string' ? URL.parse(next) : null;
	if (!url || url.origin !== GRAPH_ORIGIN || url.username || url.password) {
		throw new Error('Facebook Graph API returned an invalid pagination URL.');
	}
	url.searchParams.delete('access_token');
	url.hash = '';
	return url;
}

function toMessage(post, recipient, timeCollected) {
	if (typeof post?.id !== 'string' || !post.id.trim()) return null;
	const createdTime = post.created_time;
	if (typeof createdTime !== 'string' && typeof createdTime !== 'number') return null;
	const timeSent = new Date(typeof createdTime === 'number' ? createdTime * 1000 : createdTime);
	if (!Number.isFinite(timeSent.getTime())) return null;

	const message = {
		message_recipient: recipient,
		time_collected: timeCollected,
		time_sent: timeSent.toISOString(),
		source_type: 'facebook',
		source_message_id: post.id
	};
	if (typeof post.message === 'string') message.message_text = post.message;
	if (typeof post.permalink_url === 'string' && post.permalink_url) {
		message.source_url = post.permalink_url;
	}
	return message;
}

async function collectMentions(config, previouslyAcknowledged, signal) {
	let page = config.firstPage;
	const visitedPages = new Set();
	const acknowledged = new Set();
	let created = 0;
	let alreadyStored = 0;
	let skipped = 0;

	while (page) {
		if (visitedPages.has(page.href))
			throw new Error('Facebook Graph API repeated a pagination URL.');
		visitedPages.add(page.href);
		const result = await fetchPage(page, config.pageAccessToken, signal);
		const timeCollected = new Date().toISOString();

		for (const post of result.data) {
			const message = toMessage(post, config.recipient, timeCollected);
			if (!message) {
				skipped++;
				continue;
			}

			const id = message.source_message_id;
			if (acknowledged.has(id) || previouslyAcknowledged.has(id)) {
				alreadyStored++;
			} else {
				const result = await submitMessage(config.apiBaseUrl, message, { signal });
				if (result.created) created++;
				else alreadyStored++;
			}
			if (acknowledged.size < ACKNOWLEDGED_POST_LIMIT) acknowledged.add(id);
		}
		page = result.paging?.next == null ? null : nextPageUrl(result.paging.next);
	}

	console.log(
		`Facebook Page mentions: ${created} new, ${alreadyStored} already stored, ${skipped} skipped.`
	);
	return acknowledged;
}

async function main() {
	const { values } = parseArgs({
		options: {
			once: { type: 'boolean' },
			help: { type: 'boolean', short: 'h' }
		}
	});
	if (values.help) {
		console.log('Usage: node collectors/facebook.mjs [--once]');
		console.log('Set FACEBOOK_PAGE_ID, FACEBOOK_PAGE_ACCESS_TOKEN and MESSAGE_RECIPIENT.');
		return;
	}

	const config = readConfig();
	const shutdown = new AbortController();
	const stop = () => shutdown.abort();
	const { signal } = shutdown;
	process.once('SIGINT', stop);
	process.once('SIGTERM', stop);

	try {
		let acknowledged = new Set();
		while (!signal.aborted) {
			try {
				acknowledged = await collectMentions(config, acknowledged, signal);
			} catch (error) {
				if (signal.aborted || values.once || error instanceof FacebookAccessError) throw error;
				console.error(`Facebook poll failed. ${error.message}`);
			}
			if (values.once) return;
			await delay(config.pollIntervalMs, undefined, { signal });
		}
	} catch (error) {
		if (!signal.aborted) throw error;
	} finally {
		process.removeListener('SIGINT', stop);
		process.removeListener('SIGTERM', stop);
	}
}

try {
	await main();
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}
