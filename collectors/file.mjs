import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { DEFAULT_API_BASE_URL, submitMessage } from './client.mjs';

const usage = 'Usage: node collectors/file.mjs <messages.json|messages.jsonl|messages.ndjson>';

function parseJson(contents, label) {
	try {
		return JSON.parse(contents);
	} catch {
		throw new Error(`${label} contains invalid JSON.`);
	}
}

function* records(contents, filename) {
	if (['.jsonl', '.ndjson'].includes(extname(filename).toLowerCase())) {
		for (const [index, line] of contents.split(/\r?\n/).entries()) {
			if (!line.trim()) continue;
			const label = `Line ${index + 1}`;
			yield [label, parseJson(line, label)];
		}
		return;
	}

	const messages = parseJson(contents, 'The input file');
	if (!Array.isArray(messages)) throw new Error('The JSON input file must contain an array.');
	for (const [index, message] of messages.entries()) {
		yield [`Record ${index + 1}`, message];
	}
}

async function collect(filename) {
	const apiBaseUrl = process.env.API_BASE_URL || DEFAULT_API_BASE_URL;
	const contents = await readFile(filename, 'utf8').catch((error) => {
		throw new Error(`Could not read the input file (${error.code || 'read error'}).`);
	});
	let created = 0;
	let duplicates = 0;
	for (const [label, message] of records(contents.replace(/^\uFEFF/, ''), filename)) {
		if (message === null || typeof message !== 'object' || Array.isArray(message)) {
			throw new Error(`${label} must be a message object.`);
		}

		const result = await submitMessage(apiBaseUrl, {
			time_collected: new Date().toISOString(),
			...message
		}).catch((error) => {
			throw new Error(`${label} failed. ${error.message}`);
		});
		if (result.created) created++;
		else duplicates++;
	}
	console.log(`Created ${created} messages. Received ${duplicates} duplicate acknowledgements.`);
}

const args = process.argv.slice(2);
if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
	console.log(usage);
} else if (args.length !== 1) {
	console.error(usage);
	process.exitCode = 1;
} else {
	await collect(args[0]).catch((error) => {
		console.error(error.message);
		process.exitCode = 1;
	});
}
