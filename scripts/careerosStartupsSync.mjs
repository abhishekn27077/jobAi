import { getDatabase } from '../src/db/schema.js';
import { refreshStartupRadar } from '../src/startups/startupRadarService.js';

const db = getDatabase();
const liveWorkable = process.argv.includes('--live-workable');

console.log('--- CareerOS Startup Opportunity Radar Sync ---');
const result = await refreshStartupRadar(db, {
  triggerType: 'cli',
  fetchLiveWorkable: liveWorkable,
});
console.log(JSON.stringify({
  ok: result.ok,
  summary: result.summary,
  counts: result.overview?.counts,
  excel: result.excel,
  dashboardUrl: 'http://127.0.0.1:3000/#startup-radar',
}, null, 2));
