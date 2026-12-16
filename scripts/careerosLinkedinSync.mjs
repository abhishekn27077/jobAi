import { getDatabase } from '../src/db/schema.js';
import {
  importPilotExcelToCareerOs,
  runBengaluruResearch,
} from '../src/networking/linkedinNetworkingService.js';

async function main() {
  const db = getDatabase();
  console.log('--- CareerOS Bengaluru Job & Referral Intelligence Sync ---');

  const imp = await importPilotExcelToCareerOs(db);
  console.log('[1/2] Pilot Excel sync:', JSON.stringify(imp));

  const res = await runBengaluruResearch(db, { fresherOnly: true });
  console.log('[2/2] Bengaluru Research complete:', JSON.stringify({
    ok: res.ok,
    resultsFound: res.resultsFound,
    newRecords: res.newRecords,
    updatedRecords: res.updatedRecords,
    duplicatesSkipped: res.duplicatesSkipped,
    draftsGenerated: res.draftsGenerated,
    counts: res.overview?.counts,
    dashboardUrl: 'http://127.0.0.1:3000/#linkedin-networking',
  }, null, 2));
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
