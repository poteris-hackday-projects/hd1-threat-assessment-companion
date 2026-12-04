#!/usr/bin/env -S node --experimental-strip-types --disable-warning=ExperimentalWarning
/**
 * Try the threat assessment (src/lib/server/threat.ts) from the command line:
 *
 *   scripts/assess.ts < message.txt     assess one message read from stdin
 *   scripts/assess.ts --samples         assess every annotated message in sample-abuse.md and
 *                                       compare with the level the charity gave it
 *
 * `pnpm assess ...` works too, but pnpm prints a header line on stdout first, which breaks
 * --json in a pipe: run the script directly, or use `pnpm -s assess`.
 *
 * Options:
 *   --json          print the result as JSON instead of text
 *   --model <id>    OpenRouter model to use (default: typesafe/jev-router, TypeSafe's Jev Router,
 *                   which picks a model and reasoning effort for each request)
 *
 * The model is set here, not from OPENROUTER_MODEL: .env.development sets that for the app.
 * Needs OPENROUTER_API_KEY in .env.development.local (see README, "Settings and secrets").
 * Without it, --samples still runs the sender check, which needs no LLM.
 */
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { parseArgs } from 'node:util';
import {
	assessThreat,
	parseSender,
	senderMatchesEmail,
	type Complete
} from '../src/lib/server/threat.ts';

const DEFAULT_MODEL = 'typesafe/jev-router';
const USAGE = `Usage: scripts/assess.ts [--json] [--model <id>] < message.txt
       scripts/assess.ts --samples [--json] [--model <id>]`;

// The same settings files as `pnpm dev`, found from this file so any working directory works.
// loadEnvFile never overrides a variable that is already set, so the .local file goes first to
// win over .env.development, and anything set in the shell wins over both.
for (const name of ['.env.development.local', '.env.development']) {
	try {
		process.loadEnvFile(new URL(`../${name}`, import.meta.url));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
	}
}

function parseOptions() {
	try {
		return parseArgs({
			options: {
				samples: { type: 'boolean', default: false },
				json: { type: 'boolean', default: false },
				model: { type: 'string', default: DEFAULT_MODEL },
				help: { type: 'boolean', short: 'h', default: false }
			}
		}).values;
	} catch (error) {
		console.error(`${(error as Error).message}\n${USAGE}`);
		process.exit(2);
	}
}
const options = parseOptions();
const MODEL = options.model;
const { OPENROUTER_API_KEY } = process.env;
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
		body: JSON.stringify({ model: MODEL, messages })
	});
	if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 300)}`);
	const data = (await res.json()) as {
		model?: string;
		choices: { message: { content: string } }[];
	};
	// With a router (typesafe/jev-router, openrouter/auto) this is the model that answered.
	answeredBy = data.model ?? MODEL;
	return data.choices[0]?.message.content ?? '';
};

function printJson(value: unknown) {
	console.log(JSON.stringify(value, null, 2));
}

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
	const all = samples();

	if (!OPENROUTER_API_KEY) {
		const results = all.map(({ text }, i) => {
			const sender = parseSender(text);
			return { sample: i + 1, sender, matches_email: senderMatchesEmail(sender) };
		});
		if (options.json) {
			printJson({ sender_check_only: true, results });
		} else {
			for (const { sample, sender, matches_email } of results) {
				const who = `${sender.name ?? '(no name)'} <${sender.email ?? 'no email'}>`;
				console.log(`${sample}. ${who}: name matches email = ${matches_email}`);
			}
		}
		console.error('OPENROUTER_API_KEY is not set, so only the sender check ran (see README).');
		process.exitCode = 1;
		return;
	}

	const results = [];
	for (const [i, { text, expected }] of all.entries()) {
		const a = await assessThreat(text, complete);
		const matched = a.level === expected;
		const result = { sample: i + 1, expected, matched, ...a, answered_by: answeredBy };
		results.push(result);
		if (options.json) continue;
		const who = `${a.sender.name ?? '(no name)'} <${a.sender.email ?? 'no email'}>`;
		const mark = result.matched ? 'OK  ' : 'MISS';
		console.log(`${mark} ${result.sample}. ${who}: expected ${expected}, got ${a.level}`);
		console.log(`     ${a.reasons.join('; ')}`);
		console.log(`     answered by ${answeredBy}`);
	}
	const matched = results.filter((r) => r.matched).length;
	if (options.json) printJson({ model: MODEL, matched, total: results.length, results });
	else console.log(`\n${matched} of ${results.length} matched (model: ${MODEL})`);
}

async function runStdin() {
	const text = readFileSync(0, 'utf8').trim();
	if (!text) throw new Error('No text on stdin: pipe or redirect the message into this script.');
	if (!OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY is not set: see README.');
	const a = await assessThreat(text, complete);
	if (options.json) {
		printJson({ ...a, model: MODEL, answered_by: answeredBy });
		return;
	}
	console.log(`level      : ${a.level}`);
	console.log(`reasons    : ${a.reasons.join('; ')}`);
	console.log(`sender     : ${a.sender.name ?? '(none)'} <${a.sender.email ?? 'none'}>`);
	console.log(`identified : ${a.identifiable}`);
	console.log(`summary    : ${a.summary}`);
	console.log(`model      : ${answeredBy} (requested ${MODEL})`);
}

if (options.help) {
	console.log(USAGE);
} else {
	await (options.samples ? runSamples() : runStdin()).catch((error) => {
		console.error(error instanceof Error ? error.message : error);
		process.exitCode = 1;
	});
}
