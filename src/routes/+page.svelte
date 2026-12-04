<script lang="ts">
	type View = 'dashboard' | 'monitoring' | 'guidance' | 'setup';
	import type { PageData } from './$types';
	let { data }: { data: PageData } = $props();
	let active = $state<View>('monitoring');

	const navItems: { id: View; label: string }[] = [
		{ id: 'monitoring', label: 'Monitoring' },
		{ id: 'guidance', label: 'Guidance' },
		{ id: 'setup', label: 'Setup' }
	];

	const existingIntegrations = [{ name: 'Facebook', status: 'Connected' }];

	const newIntegrations = [
		{ name: 'X', status: 'Not set up' },
		{ name: 'Office 365 Email', status: 'Not set up' },
		{ name: 'Google Mail', status: 'Not set up' }
	];

	const severity = 2;
	const severityMax = 5;
	const severitySegments = Array.from({ length: severityMax }, (_, i) => i < severity);

	type DateRange = '7d' | 'month' | 'all';

	let range = $state<DateRange>('7d');

	const dateFilters: { id: DateRange; label: string }[] = [
		{ id: '7d', label: 'Last 7 days' },
		{ id: 'month', label: 'Last month' },
		{ id: 'all', label: 'All' }
	];

	// Reasons map to the classification questions in Resources.md.
	const REASON_PLAN = 'Someone is mentioning a specific plan to harm you';
	const REASON_SEXUAL = 'Someone is making a sexual threat';
	const REASON_CONDUCT =
		'Repeated, concerted messages across platforms — a possible course of conduct';
	const REASON_ESCALATION = 'The frequency and volume of threatening messages is escalating';

	const DAY_MS = 864e5;
	// The table's Date column is the payload's time_sent, shown as a full timestamp.
	const formatDate = (iso: string) =>
		new Date(iso).toLocaleString('en-GB', {
			day: 'numeric',
			month: 'short',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		});
	// source_type is free text (e.g. "facebook-reported", "email"); badge by keyword.
	const sourceBadge = (source: string) =>
		source.includes('facebook') ? 'facebook' : source.includes('email') ? 'email' : 'other';
	// Mock display rule: a row that carries a source URL is shown as facebook.
	const sourceLabel = (item: { source: string; sourceUrl: string | null }) =>
		item.sourceUrl ? 'facebook' : item.source;

	// Mock guidance shown per message (randomly by id) until real reasons/tags land.
	const MOCK_GUIDANCE = [
		'Mock guidance: preserve a screenshot and the URL of this message before anything else.',
		'Mock guidance: report the message to the platform and block the sender.',
		'Mock guidance: review your privacy settings and remove personal details from public profiles.',
		'Mock guidance: tell a trusted colleague and agree who watches for follow-up messages.',
		'Mock guidance: if the threat looks credible, contact the police and keep a log of everything.'
	];
	const mockGuidanceFor = (id: string) => {
		let hash = 0;
		for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
		return MOCK_GUIDANCE[hash % MOCK_GUIDANCE.length];
	};

	// Recommended actions per reason, grounded in Resources.md (PEN America field manual,
	// Online Violence Response Hub, Digital First Aid logging guide).
	const guidanceByReason: Record<string, string[]> = {
		[REASON_PLAN]: [
			'Do not engage: do not reply, argue, or delete the message yet',
			'Preserve evidence — screenshots, URLs, usernames and timestamps (see the Digital First Aid logging guide)',
			'Remove your address and other personal details from public repositories, profiles and websites',
			'Report the threat to the platform and, because it names a specific plan, to the police',
			'Secure your accounts: change passwords and enable two-factor authentication',
			'Alert trusted people in your network and ask them not to share your details'
		],
		[REASON_SEXUAL]: [
			'Do not forward or share the content; preserve it as evidence instead',
			'Report it to the platform for removal and use StopNCII.org if intimate images are involved',
			'Remove your address and personal details from public repositories and profiles',
			'Change passwords and enable two-factor authentication on all accounts',
			'Reach out to someone you trust and to the Online Violence Response Hub for support'
		],
		[REASON_CONDUCT]: [
			'Log every incident with dates, times, platforms and screenshots — the pattern matters',
			'Report the repeated messages to each platform they appear on',
			'Remove your address and personal details from public repositories and profiles',
			'Tell your team so they can recognise and report any contact from the harasser'
		],
		[REASON_ESCALATION]: [
			'Treat the escalation seriously: preserve all new messages as evidence',
			'Re-check your privacy settings and remove your address from public repositories',
			'Report to the platform and contact the police if the threats are credible',
			'Enable two-factor authentication and review who can contact you'
		]
	};

	type SeverityFilter = 'all' | 'high' | 'medium' | 'low';

	const HIGH_SEVERITY = 4;

	let severityFilter = $state<SeverityFilter>('all');
	// null = panel closed; 'summary' = the AI summary guidance; otherwise a flagged item id.
	let panel = $state<'summary' | string | null>(null);
	let showContent = $state(false);

	// Messages come from the Messages API via the server load; the date filter narrows the
	// fetched window client-side ('all' shows everything the load returned).
	let items = $derived(
		range === 'all'
			? data.messages
			: data.messages.filter(
					(message) =>
						Date.parse(message.timeSent) >= Date.now() - (range === '7d' ? 7 : 30) * DAY_MS
				)
	);
	// Always sorted by descending severity.
	let sortedItems = $derived([...items].sort((a, b) => b.score - a.score));
	let filteredItems = $derived(
		sortedItems.filter((item) => {
			if (severityFilter === 'high') return item.score >= HIGH_SEVERITY;
			if (severityFilter === 'medium') return item.score >= 2 && item.score < HIGH_SEVERITY;
			if (severityFilter === 'low') return item.score < 2;
			return true;
		})
	);
	let highCount = $derived(items.filter((item) => item.score >= HIGH_SEVERITY).length);
	let topItem = $derived(sortedItems[0] ?? null);
	let rangeLabel = $derived(
		range === 'all'
			? 'all time'
			: (dateFilters.find((filter) => filter.id === range)?.label.toLowerCase() ?? '')
	);
	let rangePhrase = $derived(range === 'all' ? 'across all messages' : `in the ${rangeLabel}`);
	let selectedItem = $derived(
		typeof panel === 'string' ? (items.find((item) => item.id === panel) ?? null) : null
	);
	let guidance = $derived.by(() => {
		if (!selectedItem) return [];
		const steps = [
			...new Set(selectedItem.reasons.flatMap((reason) => guidanceByReason[reason] ?? []))
		];
		// Until real reasons arrive, fall back to a random mock guidance line per message.
		return steps.length ? steps : [mockGuidanceFor(selectedItem.id)];
	});
	// Summary guidance: the deduplicated actions across everything currently in range.
	let summaryGuidance = $derived.by(() => {
		const steps = [
			...new Set(
				sortedItems.flatMap((item) =>
					item.reasons.flatMap((reason) => guidanceByReason[reason] ?? [])
				)
			)
		];
		return steps.length ? steps : [mockGuidanceFor(topItem?.id ?? 'summary')];
	});
	let colorFor = (value: number) => (value < 2 ? '#16a34a' : value < 3.5 ? '#d97706' : '#dc2626');
</script>

<svelte:head><title>Charity Monitor — Monitoring</title></svelte:head>

<div class="shell">
	<nav aria-label="Main">
		<button type="button" class="brand" onclick={() => (active = 'dashboard')}>
			Charity Monitor
		</button>
		<ul>
			{#each navItems as item (item.id)}
				<li>
					<button
						type="button"
						class:active={active === item.id}
						aria-current={active === item.id ? 'page' : undefined}
						onclick={() => (active = item.id)}
					>
						{item.label}
					</button>
				</li>
			{/each}
		</ul>
	</nav>

	<main>
		{#if active === 'dashboard'}
			<h1>Welcome to your dashboard</h1>
			<p class="muted">
				Flagged mentions and emails will appear here once your integrations are monitored.
			</p>
			<section class="severity" aria-label="Threat severity score">
				<p class="severity-label">
					Threat severity score <strong>{severity}/{severityMax}</strong>
				</p>
				<div class="severity-bars" aria-hidden="true">
					{#each severitySegments as filled, i (i)}
						<span class:filled></span>
					{/each}
				</div>
			</section>
		{:else if active === 'setup'}
			<h1>Setup</h1>
			<section>
				<h2>Existing integrations</h2>
				<ul class="integrations">
					{#each existingIntegrations as integration (integration.name)}
						<li>
							<span class="name">{integration.name}</span>
							<span class="badge connected">{integration.status}</span>
						</li>
					{/each}
				</ul>
			</section>
			<section>
				<h2>New integrations</h2>
				<ul class="integrations">
					{#each newIntegrations as integration (integration.name)}
						<li>
							<span class="name">{integration.name}</span>
							<span class="badge pending">{integration.status}</span>
							<button type="button" class="setup-btn">Set up</button>
						</li>
					{/each}
				</ul>
			</section>
		{:else if active === 'monitoring'}
			<h1>Monitoring</h1>
			<p class="muted">Flagged mentions and emails across your monitored channels.</p>
			{#if data.loadError}
				<p class="error">Couldn’t load messages from the Messages API: {data.loadError}</p>
			{/if}

			<section class="ai-summary" aria-label="AI summary of the most important findings">
				<h2>AI summary</h2>
				<p>
					{range === 'all' ? 'All time' : `In the ${rangeLabel}`}:
					<strong>{items.length}</strong>
					{items.length === 1 ? 'flagged message' : 'flagged messages'}, of which
					<strong>{highCount} high severity ({HIGH_SEVERITY}+/{severityMax})</strong>.
				</p>
				{#if topItem}
					<p>
						Most urgent: <strong>{topItem.reasons.join(' · ') || 'Unclassified'}</strong>
						({topItem.source}, {topItem.score}/{severityMax},
						{formatDate(topItem.timeSent)}).
					</p>
				{/if}
				<button
					type="button"
					class="summary-btn"
					class:active={panel === 'summary'}
					aria-pressed={panel === 'summary'}
					onclick={() => (panel = 'summary')}
				>
					Get summary guidance — what to do now
				</button>
			</section>

			<div class="monitoring-grid">
				<section class="table-section" aria-label="Flagged messages">
					<div class="table-header">
						<h2>Messages</h2>
						<label class="content-toggle">
							<input type="checkbox" bind:checked={showContent} />
							Show message content
						</label>
					</div>
					<div class="table-toolbar">
						<div class="date-filter" role="group" aria-label="Date range">
							{#each dateFilters as filter (filter.id)}
								<button
									type="button"
									class:active={range === filter.id}
									aria-pressed={range === filter.id}
									onclick={() => (range = filter.id)}
								>
									{filter.label}
								</button>
							{/each}
						</div>
						<label class="severity-filter">
							Severity
							<select bind:value={severityFilter}>
								<option value="all">All</option>
								<option value="high">High ({HIGH_SEVERITY}–{severityMax})</option>
								<option value="medium">Medium (2–{HIGH_SEVERITY - 1})</option>
								<option value="low">Low (under 2)</option>
							</select>
						</label>
					</div>

					<table>
						<thead>
							<tr>
								<th>Score</th>
								<th>Date</th>
								<th>Source</th>
								<th>Link</th>
								<th>Reasons</th>
							</tr>
						</thead>
						<tbody>
							{#each filteredItems as item (item.id)}
								<tr
									class:active={panel === item.id}
									aria-selected={panel === item.id}
									tabindex="0"
									onclick={() => (panel = item.id)}
									onkeydown={(e) => {
										if (e.key === 'Enter' || e.key === ' ') {
											e.preventDefault();
											panel = item.id;
										}
									}}
								>
									<td class="row-score" style:color={colorFor(item.score)}>
										{item.score}/{severityMax}
									</td>
									<td class="muted" title={item.timeSent}>{formatDate(item.timeSent)}</td>
									<td>
										<span class="badge {sourceBadge(sourceLabel(item))}">{sourceLabel(item)}</span>
									</td>
									<td>
										{#if item.sourceUrl}
											<a
												class="link-icon"
												href={item.sourceUrl}
												target="_blank"
												rel="noopener noreferrer"
												aria-label="Open original message in a new tab"
												title={item.sourceUrl}
												onclick={(e) => e.stopPropagation()}
												onkeydown={(e) => e.stopPropagation()}
											>
												<svg
													width="16"
													height="16"
													viewBox="0 0 24 24"
													fill="none"
													stroke="currentColor"
													stroke-width="2"
													stroke-linecap="round"
													stroke-linejoin="round"
													aria-hidden="true"
												>
													<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
													<path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
												</svg>
											</a>
										{/if}
									</td>
									<td>
										{#if item.reasons.length}
											<ul class="reason-list">
												{#each item.reasons as reason (reason)}
													<li>{reason}</li>
												{/each}
											</ul>
										{:else}
											<span class="muted">—</span>
										{/if}
									</td>
								</tr>
							{:else}
								<tr><td colspan="5" class="muted">No flagged messages match these filters.</td></tr>
							{/each}
						</tbody>
					</table>
				</section>

				<aside
					class="guidance-panel"
					class:open={panel !== null}
					aria-label="Guidance panel"
					aria-hidden={panel === null}
				>
					<button
						type="button"
						class="panel-close"
						aria-label="Close guidance panel"
						onclick={() => (panel = null)}
					>
						×
					</button>
					{#if panel === 'summary'}
						<h2>What to do now</h2>
						<p class="muted">
							Summary guidance across the {items.length}
							{items.length === 1 ? 'flagged message' : 'flagged messages'}
							{rangePhrase}.
						</p>
						<ul>
							{#each summaryGuidance as step (step)}
								<li>{step}</li>
							{/each}
						</ul>
					{:else if selectedItem}
						{#if showContent}
							<blockquote class="message-content">{selectedItem.message}</blockquote>
						{/if}
						<h2>Guidance</h2>
						<p class="muted">
							For the {sourceLabel(selectedItem)} item from {formatDate(selectedItem.timeSent)} — severity
							{selectedItem.score}/{severityMax}
						</p>
						{#each selectedItem.reasons as reason (reason)}
							<p class="guidance-reason"><strong>{reason}</strong></p>
						{/each}
						<ul>
							{#each guidance as step (step)}
								<li>{step}</li>
							{/each}
						</ul>
					{:else}
						<p class="muted">
							Select a row — or get the summary guidance — to see recommended actions.
						</p>
					{/if}
				</aside>
			</div>
		{:else}
			<h1>Guidance</h1>
			<p class="muted">Nothing here yet — this section is under construction.</p>
		{/if}
	</main>
</div>

<style>
	:global(body) {
		font-family: system-ui, sans-serif;
		line-height: 1.55;
		margin: 0;
		color: #1a1a1a;
	}
	.shell {
		display: grid;
		grid-template-columns: 1fr 3fr;
		min-height: 100vh;
	}
	nav {
		border-right: 1px solid #e2e2e2;
		padding: 1.5rem 1rem;
		background: #fafafa;
	}
	.brand {
		font: inherit;
		font-weight: 700;
		font-size: 1.05rem;
		margin: 0 0 1.5rem;
		padding: 0.5rem 0.75rem;
		border: none;
		background: transparent;
		cursor: pointer;
		color: inherit;
		text-align: left;
		width: 100%;
	}
	nav ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}
	nav ul button {
		display: block;
		width: 100%;
		text-align: left;
		font: inherit;
		padding: 0.5rem 0.75rem;
		border: none;
		border-radius: 0.4rem;
		background: transparent;
		cursor: pointer;
		color: inherit;
	}
	nav ul button:hover {
		background: #ececec;
	}
	nav ul button.active {
		background: #1a1a1a;
		color: #fff;
		font-weight: 600;
	}
	main {
		padding: 2rem 2.5rem;
	}
	h1 {
		margin-top: 0;
	}
	.muted {
		color: #666;
	}
	.severity {
		margin-top: 2rem;
		padding: 1rem 1.25rem;
		border: 1px solid #e2e2e2;
		border-radius: 0.5rem;
		max-width: 24rem;
	}
	.severity-label {
		margin: 0 0 0.5rem;
	}
	.severity-bars {
		display: flex;
		gap: 0.4rem;
	}
	.severity-bars span {
		height: 0.6rem;
		flex: 1;
		border-radius: 0.3rem;
		background: #e2e2e2;
	}
	.severity-bars span.filled {
		background: #d97706;
	}
	.ai-summary {
		margin-top: 1.5rem;
		padding: 1.25rem 1.5rem;
		border: 1px solid #e2e2e2;
		border-radius: 0.5rem;
		max-width: 42rem;
	}
	.ai-summary h2 {
		margin: 0 0 0.5rem;
		font-size: 1.05rem;
	}
	.ai-summary p {
		margin: 0 0 0.5rem;
	}
	.summary-btn {
		font: inherit;
		font-size: 0.9rem;
		margin-top: 0.5rem;
		padding: 0.4rem 1rem;
		border: 1px solid #1a1a1a;
		border-radius: 999px;
		background: #fff;
		cursor: pointer;
	}
	.summary-btn:hover {
		background: #f5f5f5;
	}
	.summary-btn.active {
		background: #1a1a1a;
		color: #fff;
		font-weight: 600;
	}
	.monitoring-grid {
		position: relative;
		margin-top: 1.5rem;
	}
	.table-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		margin-bottom: 0.75rem;
	}
	.table-header h2 {
		margin: 0;
		font-size: 1.1rem;
	}
	.content-toggle {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.85rem;
		color: #666;
		cursor: pointer;
	}
	.table-toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		margin-bottom: 0.75rem;
	}
	.date-filter {
		display: flex;
		gap: 0.5rem;
	}
	.date-filter button {
		font: inherit;
		font-size: 0.85rem;
		padding: 0.3rem 0.9rem;
		border: 1px solid #ccc;
		border-radius: 999px;
		background: #fff;
		cursor: pointer;
	}
	.date-filter button:hover {
		background: #f5f5f5;
	}
	.date-filter button.active {
		background: #1a1a1a;
		border-color: #1a1a1a;
		color: #fff;
		font-weight: 600;
	}
	.severity-filter {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 0.85rem;
		color: #666;
	}
	.severity-filter select {
		font: inherit;
		padding: 0.3rem 0.5rem;
		border: 1px solid #ccc;
		border-radius: 0.4rem;
		background: #fff;
	}
	.table-section table {
		width: 100%;
		border-collapse: collapse;
		border: 1px solid #e2e2e2;
		border-radius: 0.5rem;
		overflow: hidden;
	}
	.table-section th,
	.table-section td {
		text-align: left;
		padding: 0.6rem 0.75rem;
		border-bottom: 1px solid #eee;
		font-size: 0.92rem;
		vertical-align: top;
	}
	.table-section thead th {
		background: #fafafa;
		font-size: 0.8rem;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: #666;
	}
	.table-section tbody tr {
		cursor: pointer;
	}
	.table-section tbody tr:hover {
		background: #fafafa;
	}
	.table-section tbody tr.active {
		background: #f0f0f0;
		box-shadow: inset 3px 0 0 #1a1a1a;
	}
	.table-section tbody tr:last-child td {
		border-bottom: none;
	}
	.row-score {
		font-weight: 700;
		white-space: nowrap;
	}
	.reason-list {
		margin: 0;
		padding-left: 1.1rem;
	}
	.reason-list li {
		margin-bottom: 0.15rem;
	}
	.reason-list li:last-child {
		margin-bottom: 0;
	}
	.badge.facebook {
		background: #e8f0fe;
		color: #1a56c4;
	}
	.badge.email {
		background: #f3e8fd;
		color: #7c3aed;
	}
	.badge.other {
		background: #f1f1f1;
		color: #666;
	}
	.link-icon {
		display: inline-flex;
		align-items: center;
		color: #1a56c4;
		border-radius: 0.3rem;
		padding: 0.15rem;
	}
	.link-icon:hover {
		color: #0b3a8f;
		background: #e8f0fe;
	}
	.error {
		color: #b42318;
	}
	.table-section .badge {
		text-transform: capitalize;
	}
	.guidance-panel {
		position: absolute;
		top: 0;
		right: 0;
		bottom: 0;
		z-index: 10;
		width: min(62%, 34rem);
		border: 1px solid #e2e2e2;
		border-radius: 0.5rem;
		background: #fafafa;
		box-shadow: -0.5rem 0 1.5rem rgba(0, 0, 0, 0.1);
		padding: 1.25rem 1.5rem;
		overflow-y: auto;
		transform: translateX(110%);
		visibility: hidden;
		transition:
			transform 0.3s ease,
			visibility 0s linear 0.3s;
	}
	.guidance-panel.open {
		transform: translateX(0);
		visibility: visible;
		transition: transform 0.3s ease;
	}
	.panel-close {
		position: absolute;
		top: 0.6rem;
		right: 0.75rem;
		font: inherit;
		font-size: 1.2rem;
		line-height: 1;
		padding: 0.25rem 0.55rem;
		border: none;
		border-radius: 0.4rem;
		background: transparent;
		cursor: pointer;
		color: #666;
	}
	.panel-close:hover {
		background: #ececec;
		color: #1a1a1a;
	}
	.message-content {
		margin: 0 0 1rem;
		padding: 0.75rem 1rem;
		border-left: 3px solid #d97706;
		border-radius: 0 0.4rem 0.4rem 0;
		background: #fff;
		font-size: 0.92rem;
		white-space: pre-wrap;
	}
	.guidance-panel h2 {
		margin-top: 0;
		padding-right: 2rem;
	}
	.guidance-panel ul {
		margin: 0.5rem 0 0;
		padding-left: 1.25rem;
	}
	.guidance-panel li {
		margin-bottom: 0.4rem;
	}
	.integrations {
		list-style: none;
		margin: 0 0 2rem;
		padding: 0;
		max-width: 32rem;
	}
	.integrations li {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.75rem 0.25rem;
		border-bottom: 1px solid #eee;
	}
	.integrations .name {
		font-weight: 600;
		flex: 1;
	}
	.badge {
		font-size: 0.8rem;
		padding: 0.15rem 0.6rem;
		border-radius: 999px;
	}
	.badge.connected {
		background: #e7f6ec;
		color: #157347;
	}
	.badge.pending {
		background: #f1f1f1;
		color: #666;
	}
	.setup-btn {
		font: inherit;
		font-size: 0.85rem;
		padding: 0.3rem 0.8rem;
		border: 1px solid #ccc;
		border-radius: 0.4rem;
		background: #fff;
		cursor: pointer;
	}
	.setup-btn:hover {
		background: #f5f5f5;
	}
</style>
