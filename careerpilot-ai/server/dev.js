import { spawn } from 'node:child_process';
import { createDb } from './db.js';
import { importPilotWorkbooks } from './excelService.js';
import { createCareerPilotServer } from './index.js';

const PORT = Number(process.env.PORT || 3045);

const db = createDb();
const jobCount = db.prepare('SELECT COUNT(*) AS c FROM jobs').get().c;
if (jobCount === 0) {
  const stats = await importPilotWorkbooks(db);
  console.log('[CareerPilot] Imported pilot workbooks:', stats);
}

const server = createCareerPilotServer(db);
server.listen(PORT, '127.0.0.1', () => {
  console.log(`[CareerPilot] API running at http://127.0.0.1:${PORT}`);
});

const vite = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', '--port', '5173', '--host', '127.0.0.1'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.on('SIGINT', () => {
  vite.kill();
  server.close();
  process.exit(0);
});
