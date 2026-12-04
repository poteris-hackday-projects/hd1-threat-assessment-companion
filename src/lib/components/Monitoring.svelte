<script lang="ts">
    import messages from '#lib/mocks/messages.json';

    type Message = (typeof messages)[number];

    const flaggedMessages = messages.filter(
        (message) => message.severity >= 3
    );

    let selectedMessage = $state<Message | null>(null);
</script>

<h1>Threat monitoring</h1>

<div class="stats">
    <p>Total messages: {messages.length}</p>
    <p>Flagged messages: {flaggedMessages.length}</p>
    <p>
        High risk:
        {messages.filter((message) => message.severity >= 4).length}
    </p>
</div>

<h2>Flagged messages</h2>

{#each flaggedMessages as message (message.id)}
    <button
        type="button"
        class="message-card"
        class:selected={selectedMessage?.id === message.id}
        onclick={() => (selectedMessage = message)}
    >
        <div class="message-header">
            <strong>{message.source}</strong>

            <span class:high-risk={message.severity >= 4}>
                Severity: {message.severity}/5
            </span>
        </div>

        <p>{message.message}</p>

        <small>View assessment and guidance</small>
    </button>
{:else}
    <p>No flagged messages.</p>
{/each}

{#if selectedMessage}
    <section class="assessment">
        <h2>Threat assessment</h2>

        <p>{selectedMessage.message}</p>

        <strong>
            Threat severity: {selectedMessage.severity}/5
        </strong>

        <div class="severity-bars" aria-hidden="true">
            {#each Array(5) as _, i (i)}
                <span
                    class:filled={i < selectedMessage.severity}
                    class:critical={selectedMessage.severity >= 4}
                ></span>
            {/each}
        </div>

        <h2>Recommended guidance</h2>

        {#if selectedMessage.containsThreat}
            <section class="urgent">
                <h3>Personal safety</h3>
                <p>
                    If you believe you are in immediate danger,
                    call 999 in the UK.
                </p>
            </section>
        {/if}

        {#if selectedMessage.nameExposed}
            <h3>Name exposure</h3>
            <p>
                Review publicly available personal information
                and your social media privacy settings.
            </p>
        {/if}

        {#if selectedMessage.addressExposed}
            <h3>Address exposure</h3>
            <p>
                Assess your household safety and consider
                informing trusted individuals.
            </p>
        {/if}

        {#if selectedMessage.nameExposed && selectedMessage.addressExposed}
            <h3>Potential doxxing</h3>
            <p>
                Review where your personal information is
                publicly available and consider reporting
                its publication to the relevant platform.
            </p>
        {/if}

        {#if selectedMessage.coordinatedCampaign}
            <h3>Coordinated harassment</h3>
            <p>
                Document related incidents and review
                reporting options.
            </p>
        {/if}

        <h3>General guidance</h3>
        <p>
            Preserve evidence of the messages where it is
            safe to do so. Consider reporting abusive
            messages to the platform.
        </p>
    </section>
{:else}
    <p>Select a flagged message to view its guidance.</p>
{/if}

<style>
    .stats {
        display: flex;
        flex-wrap: wrap;
        gap: 1rem;
    }

    .stats p {
        border: 1px solid #ddd;
        border-radius: 0.5rem;
        padding: 1rem;
    }

    .message-card {
        display: block;
        width: 100%;
        text-align: left;
        font: inherit;
        color: inherit;
        background: white;
        border: 1px solid #ddd;
        border-radius: 0.5rem;
        padding: 1rem;
        margin-bottom: 1rem;
        cursor: pointer;
    }

    .message-card:hover {
        background: #f5f5f5;
    }

    .message-card.selected {
        outline: 2px solid #666;
    }

    .message-header {
        display: flex;
        justify-content: space-between;
    }

    .high-risk {
        color: #b42318;
        font-weight: bold;
    }

    .assessment {
        border: 1px solid #ddd;
        border-radius: 0.5rem;
        padding: 1.5rem;
        margin-top: 2rem;
    }

    .severity-bars {
        display: flex;
        gap: 0.4rem;
        margin: 1rem 0;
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

    .severity-bars span.filled.critical {
        background: #dc2626;
    }

    .urgent {
        border-left: 4px solid #dc2626;
        background: #fef2f2;
        padding: 1rem;
    }
</style>