/**
 * scripts/assess.ts, routed through TypeSafe's Jev Router on OpenRouter (typesafe/jev-router),
 * which picks a model and reasoning effort for each request. Same usage:
 *
 *   pnpm assess:jev < message.txt
 *   pnpm assess:jev --samples
 *
 * Each result says which model Jev chose. Set before assess.ts loads, so it overrides the
 * OPENROUTER_MODEL in .env.development.
 */
process.env.OPENROUTER_MODEL = 'typesafe/jev-router';
await import('./assess.ts');
