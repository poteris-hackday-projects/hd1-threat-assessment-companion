<script lang="ts">
	type View = 'dashboard' | 'monitoring' | 'guidance' | 'setup';
	import Monitoring from '#lib/components/Monitoring.svelte';
	let active = $state<View>('dashboard');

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

	type DateRange = '7d' | 'month';

	let range = $state<DateRange>('7d');

	const dateFilters: { id: DateRange; label: string }[] = [
		{ id: '7d', label: 'Last 7 days' },
		{ id: 'month', label: 'Last month' }
	];

	// Placeholder overview data until flagged items are stored in DB; reasons map to the
	// classification questions in Resources.md.
	const overview: Record<DateRange, { score: number; reasons: string[] }> = {
		'7d': {
			score: 3.2,
			reasons: [
				'Someone is mentioning a specific plan to harm you',
				'Someone is making a sexual threat'
			]
		},
		month: {
			score: 2.6,
			reasons: [
				'Repeated, concerted messages across platforms — a possible course of conduct',
				'The frequency and volume of threatening messages is escalating'
			]
		}
	};

	let score = $derived(overview[range].score);
	let reasons = $derived(overview[range].reasons);
	let fill = $derived((segment: number) => Math.max(0, Math.min(1, score - segment)) * 100);
	let severityColor = $derived(score < 2 ? '#16a34a' : score < 3.5 ? '#d97706' : '#dc2626');
</script>

<svelte:head><title>Charity Monitor — Dashboard</title></svelte:head>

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
			<p class="muted">
				A quick overview of the current threat level across your monitored channels.
			</p>

			<section class="threat-overview" aria-label="Current threat level">
				<div class="threat-score">
					<h2>Current severity score</h2>
					<p class="score">
						<strong>{score.toFixed(1)}</strong><span class="muted">/{severityMax}</span>
					</p>
				</div>
				<div
					class="meter"
					role="img"
					aria-label="Severity score {score.toFixed(1)} out of {severityMax}"
				>
					{#each Array.from({ length: severityMax }) as _, i (i)}
						<span class="bar">
							<span class="fill" style:width="{fill(i)}%" style:background-color={severityColor}
							></span>
						</span>
					{/each}
				</div>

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

				<h3>Top reasons for this threat level</h3>
				<ul class="reasons">
					{#each reasons as reason (reason)}
						<li>{reason}</li>
					{/each}
				</ul>
			</section>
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
	.threat-overview {
		margin-top: 1.5rem;
		padding: 1.25rem 1.5rem;
		border: 1px solid #e2e2e2;
		border-radius: 0.5rem;
		max-width: 36rem;
	}
	.threat-score {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 1rem;
	}
	.threat-score h2 {
		margin: 0;
		font-size: 1.05rem;
	}
	.score {
		margin: 0;
		font-size: 1.4rem;
	}
	.meter {
		display: flex;
		gap: 0.4rem;
		margin: 0.75rem 0 1.25rem;
	}
	.meter .bar {
		height: 0.7rem;
		flex: 1;
		border-radius: 0.35rem;
		background: #e2e2e2;
		overflow: hidden;
	}
	.meter .fill {
		display: block;
		height: 100%;
		border-radius: 0.35rem;
		transition: width 0.3s ease;
	}
	.date-filter {
		display: flex;
		gap: 0.5rem;
		margin-bottom: 1.25rem;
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
	.threat-overview h3 {
		margin: 0 0 0.25rem;
		font-size: 0.95rem;
	}
	.reasons {
		margin: 0.5rem 0 0;
		padding-left: 1.25rem;
	}
	.reasons li {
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
