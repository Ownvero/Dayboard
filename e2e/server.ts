import { resolve } from 'node:path';
import { buildApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { Google } from '../server/google.ts';
import { Planner } from '../server/planner.ts';
// In-memory data and a clock that starts at 10:20 on a Wednesday, so every run sees the same day.
const offset = Date.parse('2026-12-23T10:20:00Z') - Date.now();
const planner = new Planner(await openDb(undefined), () => new Date(Date.now() + offset));
const app = await buildApp({ planner, google: new Google(planner, null), ai: null, setupCode: null, secure: false, webDir: resolve('dist') });
await app.listen({ port: Number(process.env.PORT), host: '127.0.0.1' });
