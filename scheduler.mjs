import cron from 'node-cron';
import { promisify } from 'util';
import { appendFileSync } from 'fs';
import { exec } from 'child_process';

const tmDir = process.env.NEWS ? process.env.NEWS + '/' : './';
console.log(tmDir);

const execPromise = promisify(exec);

// ========== CONFIGURATION ==========
const CONFIG = {
  // Run at minute 0 of every hour (1:00, 2:00, 3:00, ...)
  cronExpression: '0 * * * *',

  // Local scripts to execute (run in sequence, in this order)
  scripts: [
    './save_yhoo.mjs',
    './save_cnbc.mjs',
    './save_bzga.mjs',
	'./save_prss.mjs',
	'./save_strt.mjs'
  ],

  // Enable file logging
  enableLogging: true,
  logFile: './scheduler.log',

  // Execution timeout per script (ms)
  // Increased from 180s to 300s to accommodate larger pcnt values
  // At pcnt=1: ~60s for yhoo, ~15s for bzga/cnbc
  // At pcnt=50: could take up to 250s depending on site
  timeout: 300000
};

// ========== LOGGER ==========
// Readable local timestamp, e.g. "2026-12-23 11:51:38 PST (UTC-08:00)"
function formatLocalTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const offset = `${sign}${pad(Math.floor(Math.abs(offsetMinutes) / 60))}:${pad(Math.abs(offsetMinutes) % 60)}`;
  const zone = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' })
    .formatToParts(date)
    .find(part => part.type === 'timeZoneName')?.value;

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} ` +
    `${zone ?? 'UTC'} (UTC${offset})`;
}

function log(message) {
  const timestamp = formatLocalTimestamp();
  const logMessage = `[${timestamp}] ${message}`;
  console.log(logMessage);

  if (CONFIG.enableLogging) {
    try {
      appendFileSync(CONFIG.logFile, logMessage + '\n');
    } catch (err) {
      console.error('Failed to write to log file:', err.message);
    }
  }
}

// ========== RUN SINGLE SCRIPT ==========
async function runScript(scriptPath, index) {
  const startTime = Date.now();
  try {
    log(`📜 [Script ${index + 1}] Executing: ${scriptPath}`);
    const { stdout, stderr } = await execPromise(`node ${scriptPath}`, {
      timeout: CONFIG.timeout,
      maxBuffer: 10 * 1024 * 1024 // 10MB
    });

    const duration = ((Date.now() - startTime) / 1000).toFixed(2);

    if (stdout && stdout.trim()) {
      log(`📤 [Script ${index + 1}] stdout:\n${stdout.trim()}`);
    }
    if (stderr && stderr.trim()) {
      log(`⚠️  [Script ${index + 1}] stderr:\n${stderr.trim()}`);
    }
    log(`✅ [Script ${index + 1}] Completed in ${duration}s: ${scriptPath}`);
    return { script: scriptPath, success: true, duration };
  } catch (error) {
    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    log(`❌ [Script ${index + 1}] Failed after ${duration}s: ${scriptPath} | Error: ${error.message}`);
    return { script: scriptPath, success: false, error: error.message, duration };
  }
}

// ========== MAIN HOURLY JOB ==========
async function runHourlyJob() {
  log('⏰ ===== Hourly Job Started =====');

  // Run scripts in sequence (one at a time). Parallel execution opens
  // multiple Chrome windows simultaneously and doubles the request rate
  // from this IP, which increases anti-bot (Cloudflare/DataDome) risk.
  const results = [];
  for (let index = 0; index < CONFIG.scripts.length; index++) {
    results.push(await runScript(CONFIG.scripts[index], index));
  }

  // Summary
  const successful = results.filter(r => r.success).length;
  const failed = results.length - successful;
  const totalTime = results.reduce((sum, r) => sum + parseFloat(r.duration || 0), 0).toFixed(2);

  log(`📊 Summary: ${successful}/${results.length} succeeded | ${failed} failed | Total: ${totalTime}s`);
  log('⏰ ===== Hourly Job Completed =====\n');
}

// ========== START SCHEDULER ==========
function start() {
  log('🚀 Hourly Scheduler started');
  log(`📋 Cron expression: "${CONFIG.cronExpression}"`);
  log(`📂 Scripts to run: ${CONFIG.scripts.length}`);
  CONFIG.scripts.forEach((s, i) => log(`   ${i + 1}. ${s}`));

  // Schedule the job
  cron.schedule(CONFIG.cronExpression, () => {
    runHourlyJob().catch(err => log(`💥 Unhandled error: ${err.message}`));
  });

  log('⏳ Waiting for next hour mark...\n');

  // Uncomment to run immediately on startup:
  // log('▶️  Running job immediately on startup...');
  runHourlyJob();
}

// ========== GRACEFUL SHUTDOWN ==========
process.on('SIGINT', () => {
  log('🛑 Scheduler stopped by user (SIGINT)');
  process.exit(0);
});

process.on('SIGTERM', () => {
  log('🛑 Scheduler terminated (SIGTERM)');
  process.exit(0);
});

process.on('uncaughtException', (err) => {
  log(`💥 Uncaught Exception: ${err.message}\n${err.stack}`);
});

process.on('unhandledRejection', (reason) => {
  log(`💥 Unhandled Rejection: ${reason}`);
});

// ========== BOOTSTRAP ==========
start();
