/**
 * Threat assessment for one abusive message, in three parts:
 *
 * 1. `parseSender` / `senderMatchesEmail`: plain code reads the sender's name and email address
 *    from an "Email: Name [address]" or "From: Name <address>" line, and checks whether the name
 *    shows up in the address (Harold Devon / harrydevon@...).
 * 2. TypeSafe's Jev answers yes/no questions about the threat markers (see MARKERS), plus whether
 *    the sender's name looks like a real person's -- that needs world knowledge (Joe Bloggs is a
 *    name, Blue Kitten isn't) that a rule can't supply. Jev is a System One model: one request
 *    asks every question and each answer is the probability of "yes". It is pinned to one build
 *    (JEV_MODEL) so results don't change under us when TypeSafe releases a new one.
 * 3. `threatLevel`: fixed rules turn the markers into a level from 1 to 5.
 *
 * The levels and markers follow the annotated examples in sample-abuse.md. That file has no
 * level-3 example, so the level-3 rule is a guess to confirm with the charity.
 *
 * No runtime imports, so scripts can run this file directly with `node --experimental-strip-types`
 * (see scripts/assess.ts); the app passes in `systemOne` from llm.ts.
 */
import type { SystemOneRequest, SystemOneResponse } from './llm.js';

export type SystemOne = (request: SystemOneRequest) => Promise<SystemOneResponse>;

/** One exact Jev build on OpenRouter. Aliases such as jev-latest move to new releases. */
export const JEV_MODEL = 'typesafe/jev-1.14-20261014';

/** A marker counts as present when Jev's probability of "yes" is at least this. */
export const THRESHOLD = 0.5;

/** What Jev is asked: one yes/no question per marker. */
export const MARKERS = {
	vague_threat:
		'Does the message threaten or wish harm on the recipient without specifics? E.g. "you will suffer", "there will be no escape", "I hope everything you love crumbles".',
	mentions_violence:
		'Does the message explicitly mention a physical violent act, such as burning, stabbing, shooting, attacking or killing, or a weapon? Count it even when the sender disclaims it or says others will do it. Insults and swearing alone do not count.',
	surveillance:
		'Does the message say the sender or others are watching, monitoring, following or tracking the recipient?',
	specific_threat:
		'Does the message threaten a concrete action the sender will take, with a detail such as a date, time, place, method or weapon?',
	personal_details:
		"Does the message include personal information about the recipient or their family, such as a home address, workplace, their children's school or names?",
	threat_to_kill: 'Does the message threaten to kill anyone?',
	sender_real_name:
		"Does the sender's name look like a real person's first and last name, rather than a nickname, pseudonym, slogan or nothing at all?"
} as const;

export type Marker = keyof typeof MARKERS;
export type Markers = Record<Marker, boolean>;

export interface Sender {
	name: string | null;
	email: string | null;
}

export interface Assessment {
	level: 1 | 2 | 3 | 4 | 5;
	/** True when the sender looks like an identifiable person (name matches email, or a real name). */
	identifiable: boolean;
	sender: Sender;
	/** Whether each marker is present: its probability is at least THRESHOLD. */
	markers: Markers;
	/** Jev's probability that each marker is present, from 0 to 1. */
	probabilities: Record<Marker, number>;
	/** Human-readable reasons for the level, in the style of sample-abuse.md. */
	reasons: string[];
	/** The exact model build that answered. */
	model: string;
	/** What the Jev call cost in US dollars, as OpenRouter reports it; null if it didn't. */
	cost: number | null;
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const SENDER_LINE = /^\s*(?:email|from|sender)\s*:\s*(.+)$/im;

/** Reads the sender from the first "Email:", "From:" or "Sender:" line, if there is one. */
export function parseSender(text: string): Sender {
	const line = SENDER_LINE.exec(text)?.[1] ?? '';
	const email = EMAIL.exec(line)?.[0] ?? null;
	const name = line
		.replace(EMAIL, '')
		.replace(/[[\]{}<>()"']/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	return { name: name || null, email };
}

/**
 * True when the name has at least two words and one of them (3+ letters) appears in the email
 * address before the @, e.g. "Harold Devon" and harrydevon@gmail.co.uk. A one-word name
 * ("figlebus" / figlebus@...) doesn't count: it is a username, not a person's name.
 */
export function senderMatchesEmail({ name, email }: Sender): boolean {
	if (!name || !email) return false;
	const words = name.toLowerCase().match(/[a-z]+/g) ?? [];
	if (words.length < 2) return false;
	const local = email.toLowerCase().split('@')[0].replace(/[^a-z]/g, '');
	return words.some((word) => word.length >= 3 && local.includes(word));
}

/**
 * The rules from sample-abuse.md:
 * 5 -- a specific threat, personal details, or a threat to kill;
 * 4 -- an identifiable sender with any vague threat, mention of violence, or surveillance;
 * 3 -- (a guess: no example) an anonymous sender who mentions violence or surveillance;
 * 2 -- a vague threat or wish of harm from an anonymous sender;
 * 1 -- abuse with no threat markers.
 */
export function threatLevel(markers: Markers, identifiable: boolean): Assessment['level'] {
	if (markers.specific_threat || markers.personal_details || markers.threat_to_kill) return 5;
	const threatening = markers.vague_threat || markers.mentions_violence || markers.surveillance;
	if (identifiable && threatening) return 4;
	if (markers.mentions_violence || markers.surveillance) return 3;
	if (markers.vague_threat) return 2;
	return 1;
}

const REASONS: Record<Marker, string> = {
	vague_threat: 'vague threat or wish of harm',
	mentions_violence: 'mentions violence',
	surveillance: 'threat of surveillance',
	specific_threat: 'specific threat (action with a date, place, method or weapon)',
	personal_details: 'includes personal details',
	threat_to_kill: 'threat to kill',
	sender_real_name: 'sender appears to use a real name'
};

const MARKER_KEYS = Object.keys(MARKERS) as Marker[];

/** Assesses one message. `text` may start with an "Email: Name [address]" line. */
export async function assessThreat(
	text: string,
	systemOne: SystemOne,
	model: string = JEV_MODEL
): Promise<Assessment> {
	const sender = parseSender(text);
	const response = await systemOne({
		model,
		state: { sender: sender.name || sender.email ? sender : null, message: text },
		questions: Object.fromEntries(
			MARKER_KEYS.map((key) => [key, { type: 'noul', instructions: MARKERS[key] }])
		)
	});

	const probabilities = {} as Record<Marker, number>;
	const markers = {} as Markers;
	for (const key of MARKER_KEYS) {
		const answer = response.answers?.[key];
		if (answer?.type !== 'noul' || typeof answer.noul !== 'number') {
			throw new Error(`${response.model ?? model} gave no yes/no answer for "${key}"`);
		}
		probabilities[key] = answer.noul;
		markers[key] = answer.noul >= THRESHOLD;
	}

	const matchesEmail = senderMatchesEmail(sender);
	const identifiable = matchesEmail || markers.sender_real_name;
	const level = threatLevel(markers, identifiable);

	const reasons = MARKER_KEYS.filter((key) => markers[key]).map((key) => REASONS[key]);
	if (matchesEmail) reasons.push("sender's name matches their email address");
	if (!reasons.length) reasons.push('no threat markers');
	return {
		level,
		identifiable,
		sender,
		markers,
		probabilities,
		reasons,
		model: response.model ?? model,
		cost: typeof response.usage?.cost === 'number' ? response.usage.cost : null
	};
}
