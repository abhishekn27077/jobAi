import { getDatabase } from '../src/db/schema.js';
import { runFullApplySync } from '../src/automation/gmailApplicationCentre.js';

const db = getDatabase();
const skipPdf = process.argv.includes('--no-pdf');
const skipGmail = process.argv.includes('--no-gmail-sync');
const skipDaily = process.argv.includes('--skip-daily');

console.log('--- CareerOS Full Sync & Approval Queue (npm run careeros:apply) ---');
const result = await runFullApplySync(db, {
  generatePdf: !skipPdf,
  syncToGmailDrafts: !skipGmail,
  runDailySweep: !skipDaily,
});
console.log(JSON.stringify(result, null, 2));
