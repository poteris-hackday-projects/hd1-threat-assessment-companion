/// <reference types="vite/client" />
import initialSchema from '../../../migrations/0001_create_messages.sql?raw';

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
}

const MAX_PAGE_SIZE = 100;
const TIMESTAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:?\d{2})$/;
const MESSAGE_ID = /^[0-9a-f]{64}$/;
const initialSchemaStatements = initialSchema
	.split(';')
	.map((sql) => sql.trim())
	.filter(Boolean);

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
	const select = db.prepare('SELECT * FROM messages WHERE id = ?').bind(id);
	const [write, read] = await db.batch<StoredMessage>([insert, select]).catch(async (error) => {
		if (
			!(error instanceof Error) ||
			!/\bno such table: (?:main\.)?messages\b/.test(error.message)
		) {
			throw error;
		}
		// The hack day deploy provisions the binding. The first submission can initialize its schema.
		const schema = initialSchemaStatements.map((sql) => db.prepare(sql));
		const results = await db.batch<StoredMessage>([...schema, insert, select]);
		return results.slice(schema.length);
	});
	const message = read.results[0];
	if (!message) throw new Error('Message was unavailable after insertion');
	return { created: write.meta.changes === 1, message };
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

	let afterTime = from;
	let afterId = '';
	const cursor = params.get('cursor');
	if (cursor !== null) {
		const [time, id, ...extra] = cursor.split('/');
		afterTime = utcTimestamp(time, 'cursor time');
		if (extra.length || !id || !MESSAGE_ID.test(id) || afterTime < from || afterTime > to) {
			throw new MessageValidationError('cursor must be a next_cursor from this time range');
		}
		afterId = id;
	}

	const { results } = await db
		.prepare(
			`
		SELECT * FROM messages
		WHERE message_recipient = ? AND (time_sent, id) > (?, ?) AND time_sent <= ?
		ORDER BY time_sent, id
		LIMIT ?
	`
		)
		.bind(recipient, afterTime, afterId, to, limit + 1)
		.all<StoredMessage>();
	const messages = results.slice(0, limit);
	if (results.length <= limit) return { messages };
	const last = messages[messages.length - 1];
	return { messages, next_cursor: `${last.time_sent}/${last.id}` };
}
