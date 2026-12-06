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
 *   --model <id>    the model to ask (default on OpenRouter: JEV_MODEL in threat.ts, one pinned
 *                   build of TypeSafe's Jev; required with --server; optional with --laya)
 *   --server <url>  send the System One requests to <url>/v1/systemone instead of OpenRouter: a
 *                   self-hosted decision model such as Kev on llama.cpp. No OpenRouter key needed.
 *   --laya          ask the Laya API on our Laya server instead (POST /laya/classify, at LAYA_URL,
 *                   default http://127.0.0.1:8000, the same as the laya_classify_*.py scripts).
 *                   Start the tunnel first: ssh -L 8000:localhost:8000 <laya-server>
 *                   Laya only picks a label, so each yes/no question becomes one request with
 *                   the labels "yes" and "no", and the marker's probability is Laya's for "yes".
 *
 * The model comes from threat.ts, not OPENROUTER_MODEL: .env.development sets that for the app's
 * chat calls, and Jev is not a chat model.
 * OpenRouter needs OPENROUTER_API_KEY in .env.development.local (see README, "Settings and
 * secrets"). Without it, --samples still runs the sender check, which needs no model.
 */
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { parseArgs } from 'node:util';
import {
	assessThreat,
	parseSender,
	senderMatchesEmail,
	JEV_MODEL,
	type SystemOne
} from '../src/lib/server/threat.ts';

type Answers = Awaited<ReturnType<SystemOne>>['answers'];

const REQUEST_TIMEOUT_MS = 120_000;
const USAGE = `Usage: scripts/assess.ts [--json] [--model <id>] [--server <url> | --laya] < message.txt
       scripts/assess.ts --samples [--json] [--model <id>] [--server <url> | --laya]`;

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

function usageError(message: string): never {
	console.error(`${message}\n${USAGE}`);
	process.exit(2);
}

/** An http(s) URL without a trailing slash, or a usage error naming where it came from. */
function baseUrl(value: string, from: string): string {
	const url = URL.parse(value);
	if (url?.protocol !== 'http:' && url?.protocol !== 'https:') {
		usageError(`${from} must be an http:// or https:// URL, not "${value}"`);
	}
	return value.replace(/\/+$/, '');
}

function parseOptions() {
	let values;
	try {
		values = parseArgs({
			options: {
				samples: { type: 'boolean', default: false },
				json: { type: 'boolean', default: false },
				model: { type: 'string' },
				server: { type: 'string' },
				laya: { type: 'boolean', default: false },
				help: { type: 'boolean', short: 'h', default: false }
			}
		}).values;
	} catch (error) {
		usageError((error as Error).message);
	}
	if (values.server !== undefined && values.laya) usageError('Use --server or --laya, not both.');
	if (values.server !== undefined && !values.model) {
		usageError('--server needs --model: the model name that server expects, e.g. kev-latest.');
	}
	return values;
}
const options = parseOptions();
const { OPENROUTER_API_KEY } = process.env;
const SERVER = options.server === undefined ? null : baseUrl(options.server, '--server');
const LAYA_URL = baseUrl(process.env.LAYA_URL || 'http://127.0.0.1:8000', 'LAYA_URL');
/** Only OpenRouter needs a key; our own servers are reached through the SSH tunnel. */
const NEEDS_KEY = SERVER === null && !options.laya;
/** With --laya an empty model means "the Laya server's default". */
const MODEL = options.model ?? (options.laya ? '' : JEV_MODEL);

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
	let res: Response;
	try {
		res = await fetch(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...headers },
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
		});
	} catch (error) {
		const reason = ((error as Error).cause as Error | undefined)?.message ?? (error as Error).message;
		const hint = NEEDS_KEY ? '' : ' Is the SSH tunnel to the server running?';
		throw new Error(`Could not reach ${url}: ${reason}.${hint}`);
	}
	if (!res.ok) throw new Error(`${url} answered HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
	return res.json();
}

// The same call as systemOne in src/lib/server/llm.ts, which reads $app/env/private and so only
// runs in the app.
const openRouterSystemOne: SystemOne = (request) =>
	postJson('https://openrouter.ai/api/v1/systemone', request, {
		authorization: `Bearer ${OPENROUTER_API_KEY}`,
		'x-title': 'Charity Tools Hack Day'
	});

/** A self-hosted server that speaks the System One API (TypeSafe's request and response). */
const serverSystemOne: SystemOne = (request) => postJson(`${SERVER}/v1/systemone`, request);

/**
 * The Laya API answers one "choice" question per request, so each yes/no question is sent on its
 * own, with the labels "yes" and "no", and Laya's probability for "yes" stands in for the answer.
 */
const layaSystemOne: SystemOne = async ({ model, state, questions }) => {
	const text = typeof state === 'string' ? state : JSON.stringify(state, null, 2);
	const answers: Answers = {};
	for (const [key, question] of Object.entries(questions)) {
		if (question.type !== 'noul') {
			throw new Error(`--laya can only ask yes/no questions, and "${key}" is "${question.type}"`);
		}
		const labels = {
			yes: question.criteria?.true ?? 'Yes: the answer to the question is yes.',
			no: question.criteria?.false ?? 'No: the answer to the question is no.'
		};
		const answer = await postJson(`${LAYA_URL}/laya/classify`, {
			text,
			instructions: question.instructions ?? '',
			labels,
			...(model ? { llmodel: model } : {})
		});
		const yes = answer?.probabilities?.yes;
		if (typeof yes !== 'number') throw new Error(`Laya gave no probability for "yes" on "${key}"`);
		answers[key] = { type: 'noul', noul: yes };
	}
	return { model: `laya${model ? ` ${model}` : ''} at ${LAYA_URL}`, answers };
};

const systemOne = options.laya ? layaSystemOne : SERVER ? serverSystemOne : openRouterSystemOne;

function formatCost(cost: number | null): string {
	if (cost !== null) return `$${cost.toFixed(6)}`;
	return NEEDS_KEY ? 'not reported' : 'none (our own server)';
}

function formatProbabilities(probabilities: Record<string, number>): string {
	return Object.entries(probabilities)
		.map(([marker, p]) => `${marker} ${p.toFixed(2)}`)
		.join(', ');
}

function printJson(value: unknown) {
	console.log(JSON.stringify(value, null, 2));
}

/**
 * The messages in sample-abuse.md, without their annotations, and the level each was given.
 * Each message starts at its "Email:" (or "From:") line and runs to the next one; its level is in
 * the "[Threat ...]" note after it. Splitting on sender lines rather than on "---" separators
 * copes with a note that sits after its own separator, as Blue Kitten's does.
 */
function samples(): { text: string; expected: number }[] {
	const body = readFileSync(new URL('../sample-abuse.md', import.meta.url), 'utf8');
	const chunks = body.split(/^(?=(?:email|from)\s*:)/im).slice(1); // drop the intro line
	const found = [];
	for (const [i, chunk] of chunks.entries()) {
		const expected = Number(/Level:?\s*(\d)/i.exec(chunk)?.[1]);
		const text = chunk
			.replace(/\[Threat[\s\S]*$/, '')
			.replace(/^-{3,}\s*$/gm, '')
			.replace(/^Content of message:\n/m, '')
			.trim();
		if (!expected) {
			console.error(`sample-abuse.md message ${i + 1} has no "Level" in its note: skipped.`);
			continue;
		}
		found.push({ text, expected });
	}
	return found;
}

async function runSamples() {
	const all = samples();

	if (NEEDS_KEY && !OPENROUTER_API_KEY) {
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
		const a = await assessThreat(text, systemOne, MODEL);
		const matched = a.level === expected;
		const result = { sample: i + 1, expected, matched, ...a };
		results.push(result);
		if (options.json) continue;
		const who = `${a.sender.name ?? '(no name)'} <${a.sender.email ?? 'no email'}>`;
		const mark = result.matched ? 'OK  ' : 'MISS';
		console.log(`${mark} ${result.sample}. ${who}: expected ${expected}, got ${a.level}`);
		console.log(`     ${a.reasons.join('; ')}`);
		console.log(`     ${formatProbabilities(a.probabilities)}`);
		console.log(`     cost ${formatCost(a.cost)}`);
	}
	const matched = results.filter((r) => r.matched).length;
	const answeredBy = [...new Set(results.map((r) => r.model))].join(', ');
	// Null if OpenRouter left the cost out of any response, rather than a total that's too low.
	const totalCost = results.some((r) => r.cost === null)
		? null
		: results.reduce((sum, r) => sum + (r.cost ?? 0), 0);
	if (options.json) {
		printJson({ model: answeredBy, matched, total: results.length, total_cost: totalCost, results });
	} else {
		console.log(`\n${matched} of ${results.length} matched (model: ${answeredBy})`);
		console.log(`total cost ${formatCost(totalCost)}`);
	}
}

async function runStdin() {
	const text = readFileSync(0, 'utf8').trim();
	if (!text) throw new Error('No text on stdin: pipe or redirect the message into this script.');
	if (NEEDS_KEY && !OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY is not set: see README.');
	const a = await assessThreat(text, systemOne, MODEL);
	if (options.json) {
		printJson(a);
		return;
	}
	console.log(`level      : ${a.level}`);
	console.log(`reasons    : ${a.reasons.join('; ')}`);
	console.log(`sender     : ${a.sender.name ?? '(none)'} <${a.sender.email ?? 'none'}>`);
	console.log(`identified : ${a.identifiable}`);
	console.log(`markers    : ${formatProbabilities(a.probabilities)}`);
	console.log(`model      : ${a.model}`);
	console.log(`cost       : ${formatCost(a.cost)}`);
}

if (options.help) {
	console.log(USAGE);
} else {
	await (options.samples ? runSamples() : runStdin()).catch((error) => {
		console.error(error instanceof Error ? error.message : error);
		process.exitCode = 1;
	});
}
