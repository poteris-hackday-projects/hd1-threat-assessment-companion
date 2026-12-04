export const DEFAULT_API_BASE_URL = 'http://localhost:8787';

export async function submitMessage(apiBaseUrl, message, { signal } = {}) {
	let endpoint;
	try {
		endpoint = new URL('/api/messages', apiBaseUrl);
		if (
			!['http:', 'https:'].includes(endpoint.protocol) ||
			endpoint.username ||
			endpoint.password
		) {
			throw new Error();
		}
	} catch {
		throw new Error('API_BASE_URL must be an HTTP or HTTPS URL without credentials.');
	}

	const timeout = AbortSignal.timeout(30_000);
	let response;
	try {
		response = await fetch(endpoint, {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify(message),
			redirect: 'manual',
			signal: signal ? AbortSignal.any([signal, timeout]) : timeout
		});
	} catch {
		if (signal?.aborted) throw new Error('Message submission was cancelled.');
		if (timeout.aborted) throw new Error('Message submission timed out.');
		throw new Error('Could not connect to the message API.');
	}

	const result = await response.json().catch(() => null);
	if (response.status !== 200 && response.status !== 201) {
		const detail =
			response.status === 400 && typeof result?.error === 'string' ? ` ${result.error}` : '';
		throw new Error(`Message API returned HTTP ${response.status}.${detail}`);
	}

	if (result?.created !== (response.status === 201) || !result.message) {
		throw new Error('Message API returned an invalid submission response.');
	}
	return result;
}
