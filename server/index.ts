import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { buildApp } from './app.ts';
import { openDb } from './db.ts';
import { Google } from './google.ts';
import { Planner } from './planner.ts';

const env = process.env, prod = env.NODE_ENV === 'production', port = Number(env.PORT ?? 4870);
const fail = (m: string): never => { console.error(m); process.exit(1); };
if (prod && !env.DATABASE_URL) fail('Set DATABASE_URL. Without it your plans would be lost on every restart.');
if (prod && !env.SETUP_CODE) fail('Set SETUP_CODE. Without it anyone who finds the address first could claim your planner.');

const base = (env.PUBLIC_URL ?? env.RENDER_EXTERNAL_URL ?? `http://localhost:${port}`).replace(/\/$/, '');
if (env.GOOGLE_CLIENT_ID && (env.APP_SECRET ?? '').length < 32) fail('Set APP_SECRET to at least 32 random characters. It encrypts your Google sign-in.');
const dir = resolve(env.DATA_DIR ?? '.data');
if (!env.DATABASE_URL) mkdirSync(dir, { recursive: true });

const planner = new Planner(await openDb(env.DATABASE_URL, dir));
const google = new Google(planner, env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? {
  clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, appSecret: env.APP_SECRET!, redirectUri: `${base}/api/google/callback`,
} : null);
const app = await buildApp({
  planner, google, ai: env.ANTHROPIC_API_KEY ? new Anthropic({ timeout: 90_000 }) : null,
  setupCode: env.SETUP_CODE ?? null, secure: prod, webDir: resolve('dist'),
});
await app.listen({ port, host: prod ? '0.0.0.0' : '127.0.0.1' });
console.log(`Ownvero Planner is running at ${base}`);
for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, async () => { await app.close(); await planner.db.close(); process.exit(0); });
