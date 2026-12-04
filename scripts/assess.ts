/**
 * Try the threat assessment (src/lib/server/threat.ts) from the command line:
 *
 *   pnpm assess < message.txt     assess one message read from stdin
 *   pnpm assess --samples         assess every annotated message in sample-abuse.md and
 *                                 compare with the level the charity gave it
 *
 * Needs OPENROUTER_API_KEY in .env.development.local (see README, "Settings and secrets").
 * Without it, --samples still runs the sender check, which needs no LLM.
 */
import { readFileSync } from 'node:fs';
import {
	assessThreat,
	parseSender,
	senderMatchesEmail,
	type Complete
} from '../src/lib/server/threat.ts';

const { OPENROUTER_API_KEY } = process.env;
const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || 'openrouter/auto';
let answeredBy = '';

// The same call as src/lib/server/llm.ts, which reads $app/env/private and so only runs in the app.
const complete: Complete = async (messages) => {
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
	const data = (await res.json()) as {
		model?: string;
		choices: { message: { content: string } }[];
	};
	// With a router (openrouter/auto, typesafe/jev-router) this is the model that answered.
	answeredBy = data.model ?? OPENROUTER_MODEL;
	return data.choices[0]?.message.content ?? '';
};

/** The messages in sample-abuse.md, without their annotations, and the level each was given. */
function samples(): { text: string; expected: number }[] {
	const body = readFileSync(new URL('../sample-abuse.md', import.meta.url), 'utf8');
	return body
		.split('\n')
		.slice(1) // "All data has been anonymised..."
		.join('\n')
		.split(/\n-{4,}\n/)
		.map((block) => {
			const expected = Number(/Level:?\s*(\d)/i.exec(block)?.[1]);
			const text = block
				.replace(/\[Threat[\s\S]*$/, '')
				.replace(/^Content of message:\n/m, '')
				.trim();
			return { text, expected };
		})
		.filter((sample) => sample.text && sample.expected);
}

async function runSamples() {
	let right = 0;
	const all = samples();
	for (const [i, { text, expected }] of all.entries()) {
		const sender = parseSender(text);
		const who = `${sender.name ?? '(no name)'} <${sender.email ?? 'no email'}>`;
		if (!OPENROUTER_API_KEY) {
			console.log(`${i + 1}. ${who}: name matches email = ${senderMatchesEmail(sender)}`);
			continue;
		}
		const a = await assessThreat(text, complete);
		if (a.level === expected) right++;
		const mark = a.level === expected ? 'OK  ' : 'MISS';
		console.log(`${mark} ${i + 1}. ${who}: expected ${expected}, got ${a.level}`);
		console.log(`     ${a.reasons.join('; ')}`);
		console.log(`     answered by ${answeredBy}`);
	}
	if (!OPENROUTER_API_KEY) {
		console.log('\nOPENROUTER_API_KEY is not set, so only the sender check ran (see README).');
		process.exitCode = 1;
	} else {
		console.log(`\n${right} of ${all.length} matched (model: ${OPENROUTER_MODEL})`);
	}
}

async function runStdin() {
	const text = readFileSync(0, 'utf8').trim();
	if (!text) throw new Error('No text on stdin: pipe or redirect the message into this script.');
	if (!OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY is not set: see README.');
	const a = await assessThreat(text, complete);
	console.log(`level      : ${a.level}`);
	console.log(`reasons    : ${a.reasons.join('; ')}`);
	console.log(`sender     : ${a.sender.name ?? '(none)'} <${a.sender.email ?? 'none'}>`);
	console.log(`identified : ${a.identifiable}`);
	console.log(`summary    : ${a.summary}`);
	console.log(`model      : ${answeredBy} (requested ${OPENROUTER_MODEL})`);
}

await (process.argv.includes('--samples') ? runSamples() : runStdin()).catch((error) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});
