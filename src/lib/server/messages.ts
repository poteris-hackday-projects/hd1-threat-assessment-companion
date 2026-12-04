/// <reference types="vite/client" />
import initialSchema from '../../../migrations/0001_create_messages.sql?raw';
import classificationSchema from '../../../migrations/0002_classify_messages.sql?raw';
import { classifyMessage } from './classify-message.js';

interface MessageInput {
	message_recipient: string;
	time_collected: string;
	time_sent: string;
	source_type: string | null;
	source_url: string | null;
	source_message_id: string | null;
	message_text: string | null;
}

interface StoredMessage extends MessageInput {
	id: string;
	severity: number;
	tags: string;
	classified_at: string | null;
}

type ClassificationCandidate = Pick<StoredMessage, 'id' | 'message_text'>;

const MAX_PAGE_SIZE = 100;
const BACKFILL_LIMIT = 5;
const LEASE_MS = 120_000;
const RETRY_MS = 30_000;
const TIMESTAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:?\d{2})$/;
const MESSAGE_ID = /^[0-9a-f]{64}$/;
const schemaStatements = `${initialSchema}\n${classificationSchema}`
	.split(';')
	.map((sql) => sql.trim())
	.filter(Boolean);
const MESSAGE_SELECT = `
	SELECT messages.*, message_classifications.classified_at
	FROM messages LEFT JOIN message_classifications ON message_classifications.message_id = messages.id
`;

export class MessageValidationError extends Error {}

function requiredText(value: unknown, field: string, maxLength: number): string {
	const text = typeof value === 'string' ? value.trim() : '';
	if (!text || text.length > maxLength) {
		throw new MessageValidationError(
			`${field} must be a non-empty string of at most ${maxLength} characters`
		);
	}
	return text;
}

function optionalText(value: unknown, field: string, maxLength: number): string | null {
	return value == null ? null : requiredText(value, field, maxLength);
}

function utcTimestamp(value: unknown, field: string): string {
	const match = typeof value === 'string' ? TIMESTAMP.exec(value) : null;
	if (match) {
		const [, local, fraction = '', zone] = match;
		const seconds = `${local}.${fraction.slice(0, 3).padEnd(3, '0')}`;
		const wallTime = new Date(`${seconds}Z`);
		const instant = new Date(`${seconds}${zone}`);
		// Date can roll invalid calendar dates into the next month.
		if (
			Number.isFinite(wallTime.getTime()) &&
			wallTime.toISOString() === `${seconds}Z` &&
			Number.isFinite(instant.getTime())
		) {
			const iso = instant.toISOString();
			if (iso.length === 24) return iso;
		}
	}
	throw new MessageValidationError(`${field} must be an ISO 8601 timestamp with a time zone`);
}

export function parseMessage(input: unknown): MessageInput {
	if (input === null || typeof input !== 'object' || Array.isArray(input)) {
		throw new MessageValidationError('Expected one message object');
	}
	const fields = input as Record<string, unknown>;
	const sourceUrl = optionalText(fields.source_url, 'source_url', 4096);
	if (sourceUrl !== null) {
		const url = URL.parse(sourceUrl);
		if (url?.protocol !== 'http:' && url?.protocol !== 'https:') {
			throw new MessageValidationError('source_url must be an absolute HTTP or HTTPS URL');
		}
	}
	const text = fields.message_text ?? null;
	if (text !== null && (typeof text !== 'string' || text.length > 100_000)) {
		throw new MessageValidationError('message_text must be a string of at most 100000 characters');
	}

	return {
		message_recipient: requiredText(fields.message_recipient, 'message_recipient', 320),
		time_collected: utcTimestamp(fields.time_collected, 'time_collected'),
		time_sent: utcTimestamp(fields.time_sent, 'time_sent'),
		source_type: optionalText(fields.source_type, 'source_type', 100),
		source_url: sourceUrl,
		source_message_id: optionalText(fields.source_message_id, 'source_message_id', 1024),
		message_text: text
	};
}

async function messageId(message: MessageInput): Promise<string> {
	const sourceIdentity =
		message.source_message_id === null
			? ['fingerprint', message.time_sent, message.source_url, message.message_text]
			: ['source_message_id', message.source_message_id];
	const identity = JSON.stringify([message.message_recipient, message.source_type, sourceIdentity]);
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function withMessageSchema<T>(db: D1Database, run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (error) {
		if (
			!(error instanceof Error) ||
			!/\bno such table: (?:main\.)?(?:messages|message_classifications)\b/.test(error.message)
		) {
			throw error;
		}
		// Both migrations are safe to apply using the Worker's existing D1 binding.
		await db.batch(schemaStatements.map((sql) => db.prepare(sql)));
		return run();
	}
}

async function classifyStoredMessage(db: D1Database, message: ClassificationCandidate) {
	const claimToken = crypto.randomUUID();
	const now = Date.now();
	const lease = await db
		.prepare(
			`
		INSERT INTO message_classifications (message_id, claim_token, lease_until)
		SELECT id, ?, ? FROM messages WHERE id = ? AND severity = 1
		ON CONFLICT (message_id) DO UPDATE SET
			claim_token = excluded.claim_token, lease_until = excluded.lease_until
		WHERE message_classifications.classified_at IS NULL AND message_classifications.lease_until <= ?
	`
		)
		.bind(claimToken, now + LEASE_MS, message.id, now)
		.run();
	if (lease.meta.changes !== 1) return 'skipped';

	let result: Awaited<ReturnType<typeof classifyMessage>>;
	try {
		result = await classifyMessage(message.message_text);
	} catch {
		// Leave the original score intact and give transient model failures time to clear.
		await db
			.prepare(
				'UPDATE message_classifications SET lease_until = ? WHERE message_id = ? AND claim_token = ?'
			)
			.bind(Date.now() + RETRY_MS, message.id, claimToken)
			.run();
		return 'failed';
	}

	const classifiedAt = new Date().toISOString();
	const [mark] = await db.batch([
		db
			.prepare(
				`
			UPDATE message_classifications SET classified_at = ?
			WHERE message_id = ? AND claim_token = ? AND classified_at IS NULL
				AND EXISTS (SELECT 1 FROM messages WHERE id = message_id AND severity = 1)
		`
			)
			.bind(classifiedAt, message.id, claimToken),
		db
			.prepare(
				`
			UPDATE messages SET severity = ?, tags = ?
			WHERE id = ? AND severity = 1 AND EXISTS (
				SELECT 1 FROM message_classifications
				WHERE message_id = messages.id AND claim_token = ? AND classified_at = ?
			)
		`
			)
			.bind(result.severity, result.tags.join(','), message.id, claimToken, classifiedAt)
	]);
	return mark.meta.changes === 1 ? 'classified' : 'skipped';
}

export async function saveMessage(db: D1Database, input: MessageInput) {
	const id = await messageId(input);
	const severity = 1;
	const insert = db
		.prepare(
			`
		INSERT INTO messages (
			id, message_recipient, time_collected, time_sent, source_type, source_url,
			source_message_id, message_text, severity
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (id) DO NOTHING
	`
		)
		.bind(
			id,
			input.message_recipient,
			input.time_collected,
			input.time_sent,
			input.source_type,
			input.source_url,
			input.source_message_id,
			input.message_text,
			severity
		);
	const select = db.prepare(`${MESSAGE_SELECT} WHERE messages.id = ?`).bind(id);
	const [write, read] = await withMessageSchema(db, () =>
		db.batch<StoredMessage>([insert, select])
	);
	let message = read.results[0];
	if (!message) throw new Error('Message was unavailable after insertion');
	if (message.severity === 1 && message.classified_at === null) {
		await classifyStoredMessage(db, message);
		message = (await select.first<StoredMessage>()) ?? message;
	}
	return { created: write.meta.changes === 1, message };
}

export async function backfillMessages(db: D1Database) {
	const ready = db
		.prepare(
			`
		SELECT messages.id, messages.message_text
		FROM messages LEFT JOIN message_classifications ON message_classifications.message_id = messages.id
		WHERE messages.severity = 1 AND message_classifications.classified_at IS NULL
			AND COALESCE(message_classifications.lease_until, 0) <= ?
		ORDER BY messages.time_collected, messages.id
		LIMIT ?
	`
		)
		.bind(Date.now(), BACKFILL_LIMIT);
	const { results } = await withMessageSchema(db, () => ready.all<ClassificationCandidate>());
	const outcomes = await Promise.all(results.map((message) => classifyStoredMessage(db, message)));
	const classified = outcomes.filter((outcome) => outcome === 'classified').length;
	const failed = outcomes.filter((outcome) => outcome === 'failed').length;
	const remaining = await db
		.prepare(
			`
		SELECT COUNT(*) AS count
		FROM messages LEFT JOIN message_classifications ON message_classifications.message_id = messages.id
		WHERE messages.severity = 1 AND message_classifications.classified_at IS NULL
	`
		)
		.first<number>('count');
	return { attempted: classified + failed, classified, failed, remaining: remaining ?? 0 };
}

export async function listMessages(db: D1Database, params: URLSearchParams) {
	const recipient = requiredText(params.get('message_recipient'), 'message_recipient', 320);
	const from = utcTimestamp(params.get('from'), 'from');
	const to = utcTimestamp(params.get('to'), 'to');
	if (from > to) throw new MessageValidationError('from must be on or before to');

	const rawLimit = params.get('limit');
	const limit = rawLimit === null ? MAX_PAGE_SIZE : Number(rawLimit);
	if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
		throw new MessageValidationError(`limit must be an integer from 1 to ${MAX_PAGE_SIZE}`);
	}
	const sort = params.get('sort') ?? 'time_sent';
	if (sort !== 'time_sent' && sort !== 'severity') {
		throw new MessageValidationError('sort must be time_sent or severity');
	}
	const ranked = sort === 'severity';

	let afterTime = from;
	let afterId = '';
	let afterSeverity = 5;
	const cursor = params.get('cursor');
	if (cursor !== null) {
		const parts = cursor.split('/');
		if (ranked) {
			const severity = parts.shift();
			if (!severity || !/^[0-5]$/.test(severity)) {
				throw new MessageValidationError('cursor must be a next_cursor for this sort');
			}
			afterSeverity = Number(severity);
		}
		const [time, id, ...extra] = parts;
		afterTime = utcTimestamp(time, 'cursor time');
		if (extra.length || !id || !MESSAGE_ID.test(id) || afterTime < from || afterTime > to) {
			throw new MessageValidationError('cursor must be a next_cursor from this time range');
		}
		afterId = id;
	}

	const pageBoundary = ranked
		? '(-messages.severity, messages.time_sent, messages.id) > (?, ?, ?)'
		: '(messages.time_sent, messages.id) > (?, ?)';
	const values = ranked ? [-afterSeverity, afterTime, afterId] : [afterTime, afterId];
	const order = ranked ? 'messages.severity DESC, ' : '';
	const query = db
		.prepare(
			`
		${MESSAGE_SELECT}
		WHERE messages.message_recipient = ? AND messages.time_sent BETWEEN ? AND ? AND ${pageBoundary}
		ORDER BY ${order}messages.time_sent, messages.id
		LIMIT ?
	`
		)
		.bind(recipient, from, to, ...values, limit + 1);
	const { results } = await withMessageSchema(db, () => query.all<StoredMessage>());
	const messages = results.slice(0, limit);
	if (results.length <= limit) return { messages };
	const last = messages[messages.length - 1];
	const cursorPrefix = ranked ? `${last.severity}/` : '';
	return { messages, next_cursor: `${cursorPrefix}${last.time_sent}/${last.id}` };
}
