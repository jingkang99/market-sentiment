import { execSync } from 'child_process';
import { JSDOM, VirtualConsole } from 'jsdom';

import os from 'os';
import fs from 'fs';
import path from 'path';
import puppeteer from 'puppeteer';
import { createHash } from 'crypto';
import process from 'process';

const sqldb = process.env.SQLDB || '/opt/trailbase/traildepot/data/main.db';
const tmDir = process.env.NEWS ? process.env.NEWS + '/' : './';

/**
 * Parse relative time strings like "40m", "2h", "3d" into milliseconds
 * @returns {number|null} Returns null if parsing fails
 */
function parseDuration(input) {
  if (typeof input !== 'string') return null;

  // Supports: 40m, 2h, 1.5h, 30s, 500ms, 3d, 2w, 3mo, 1y, also "40 minutes" / "2 hours"
  const re = /^(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|sec|secs|seconds?|m|min|mins|minutes?|h|hr|hrs|hours?|d|days?|w|weeks?|mo|months?|y|years?)$/i;
  const match = input.trim().match(re);
  if (!match) return null;

  const value = parseFloat(match[1]);
  const unit = match[2].toLowerCase();

  const table = {
    ms: 1, millisecond: 1, milliseconds: 1,
    s: 1000, sec: 1000, secs: 1000, second: 1000, seconds: 1000,
    m: 60_000, min: 60_000, mins: 60_000, minute: 60_000, minutes: 60_000,
    h: 3_600_000, hr: 3_600_000, hrs: 3_600_000, hour: 3_600_000, hours: 3_600_000,
    d: 86_400_000, day: 86_400_000, days: 86_400_000,
    w: 604_800_000, week: 604_800_000, weeks: 604_800_000,
    mo: 2_629_800_000, month: 2_629_800_000, months: 2_629_800_000, // average of 30.4375 days
    y: 31_557_600_000, year: 31_557_600_000, years: 31_557_600_000,
  };

  return value * table[unit];
}

/**
 * Returns a past moment based on a relative time string
 * @param {string} input      e.g. "40m", "2h"
 * @param {Date}   [now]      Base time, defaults to current time (convenient for testing)
 * @returns {Date} The past point in time
 */
function timeAgo(input, now = new Date()) {
  const ms = parseDuration(input);
  if (ms === null) {
    throw new Error(`Invalid duration format: "${input}" (expected e.g. "40m", "2h", "3d")`);
  }
  return new Date(now.getTime() - ms);
}

/**
 * Parse various date/time formats into a Date object
 * Supports: "4 hours ago", "2026-12-12T18:07:00.000Z", "Aug 18, 2026", relative like "40m", "2h"
 * @param {string} input - Date string from website
 * @returns {Date|null}
 */
function parseTimeString(input) {
  if (!input || typeof input !== 'string') return null;

  // Try ISO format first (from datetime attribute)
  const isoMatch = input.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})/);
  if (isoMatch) {
    const d = new Date(isoMatch[1] + 'Z');
    if (!isNaN(d.getTime())) return d;
  }
  
  // Try "4 hours ago", "5 mins ago" patterns
  const agoMatch = input.match(/(\d+)\s*(second|minute|hour|day|week|month|year)s?\s*ago/i);
  if (agoMatch) {
    const num = parseInt(agoMatch[1]);
    const unit = agoMatch[2].toLowerCase();
    const table = {
      second: 1000, minute: 60_000, hour: 3_600_000,
      day: 86_400_000, week: 604_800_000, month: 2_629_800_000, year: 31_557_600_000
    };
    return new Date(Date.now() - num * table[unit]);
  }
  
  // Try absolute date format like "Aug 18, 2026", "Dec 12, 2026", or "December 18, 2026"
  if (!/\d{1,2}:\d{2}/.test(input)) {
    const dateMatch = input.match(/\b([A-Za-z]{3,9})\s+(\d{1,2}),\s*(\d{4})/);
    if (dateMatch) {
      const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
      const month = months.indexOf(dateMatch[1].slice(0, 3).toLowerCase());
      if (month >= 0) {
        const d = new Date(parseInt(dateMatch[3]), month, parseInt(dateMatch[2]), 12, 0, 0);
        if (!isNaN(d.getTime())) return d;
      }
    }
  }
  
  // Try relative duration like "40m", "2h"
  const durationMs = parseDuration(input);
  if (durationMs !== null) {
    return new Date(Date.now() - durationMs);
  }
  
  // Last resort: let Date parse it
  const d = new Date(input);
  return isNaN(d.getTime()) ? null : d;
}

/** Convert to a local-timezone ISO string (with timezone offset), e.g. 2026-11-29T14:53:05-08:00 */
function toLocalISO(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const offStr = `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
         `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${offStr}`;
}

/** Human-readable format, e.g. "2026-11-29 14:53:05" */
function formatDate(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
         `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** One-stop: directly returns the formatted string */
export function getTimeAgoString(input, now = new Date()) {
  const date = parseTimeString(input);
  return date ? formatDate(date) : formatDate(now);
}

// ---- DOM
export function extractHtmlText(html, xpath) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.forwardTo(console, { jsdomErrors: "none" });

    const { document } = new JSDOM(html, { virtualConsole }).window;

    // Use ORDERED_NODE_SNAPSHOT_TYPE which works with both text and attribute results
    const result = document.evaluate(
        xpath,
        document,
        null,
        document.defaultView.XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
        null
    );

    const reslt = [];
    for (let i = 0; i < result.snapshotLength; i++) {
        const node = result.snapshotItem(i);
        // For attribute nodes, use nodeValue; for text nodes, use textContent
        const text = node.nodeType === 2 ? node.nodeValue : node.textContent;
        reslt.push(text?.trim() ?? '');
    }
    return reslt;
}

export async function scrollToBottom(page) {
	let previousHeight;
	while (true) {
		previousHeight = await page.evaluate(() => document.body.scrollHeight);
		await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));

		await new Promise(resolve => setTimeout(resolve, 1500));

		const newHeight = await page.evaluate(() => document.body.scrollHeight);
		if (newHeight === previousHeight) { break; }
	}
}

async function autoScrollToBottom(page, maxSteps = 15) {
  for (let i = 0; i < maxSteps; i++) {
    const atBottom = await page.evaluate(() => {
      const prevHeight = document.body.scrollHeight;
      window.scrollBy(0, Math.floor(window.innerHeight * 0.85));
      return window.scrollY + window.innerHeight >= prevHeight - 50;
    });
    await new Promise((r) => setTimeout(r, 400));
    if (atBottom) break;
  }
}

function generate9DigitId(inputString) {
	const hash = createHash('sha256').update(inputString).digest('hex');
	const numericValue = BigInt(`0x${hash.slice(0, 12)}`);
	const nineDigitId = (numericValue % 900000000n) + 100000000n;
	return nineDigitId.toString();
}

async function clickLoadMoreCNBC(page) {
	await autoScrollToBottom(page);
	
    const buttonHandle = await page.evaluateHandle(() => {
      const candidates = Array.from(
        document.querySelectorAll('button, [role="button"], a')
      );
      return (
        candidates.find((el) => {
          const text = (el.innerText || el.textContent || '')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          const visible =
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            rect.width > 0 &&
            rect.height > 0;
          return visible && (text === 'load more' || text.startsWith('load more'));
        }) || null
      );
    });

    const element = buttonHandle.asElement();
    if (!element) {
      throw new Error('Could not find a visible "Load More" button on the page.');
    }

    await element.scrollIntoViewIfNeeded();
    await element.click();
	await new Promise(r => setTimeout(r, 2500));
}

// ---- Human-like interaction helpers ----
// Bot detection flags instant jumps and teleporting cursors, so we ease
// the mouse along a path with jitter and use randomized delays everywhere.
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

/** Move the mouse from a random start point to (targetX, targetY) in eased steps */
async function humanMouseMove(page, targetX, targetY) {
	const vp = page.viewport() || { width: 1920, height: 1080 };
	const startX = rand(100, vp.width - 100);
	const startY = rand(100, vp.height - 100);
	await page.mouse.move(startX, startY);
	await sleep(rand(200, 500));

	const steps = rand(15, 30);
	for (let i = 1; i <= steps; i++) {
		const t = i / steps;
		const ease = 1 - Math.pow(1 - t, 3); // ease-out cubic
		const x = startX + (targetX - startX) * ease + rand(-3, 3);
		const y = startY + (targetY - startY) * ease + rand(-3, 3);
		await page.mouse.move(x, y);
		await sleep(rand(8, 25));
	}
	await page.mouse.move(targetX, targetY);
	await sleep(rand(100, 300));
}

/** Scroll down gradually with mouse-wheel events, like a real reader */
async function humanScroll(page) {
	const vp = page.viewport() || { width: 1920, height: 1080 };
	const total = rand(vp.height * 2, vp.height * 4);
	let pos = 0;
	while (pos < total) {
		const delta = rand(60, 180);
		pos += delta;
		await page.mouse.wheel({ deltaY: delta });
		await sleep(rand(80, 250));
	}
	await sleep(rand(500, 1200));
}

export async function parseNewsTitle(urlMap, pcnt, item){
	// Check if any URL is thestreet.com or benzinga.com (requires headless: false
	// for DataDome/Cloudflare bypass)
	const needsVisibleBrowser = Array.from(urlMap.values()).some(url =>
		/www\.(thestreet|benzinga)\.com/.test(url)
	);
	
	// Use a FRESH profile directory per run. Cloudflare/DataDome flag a
	// profile after automated visits, so reusing one profile makes every
	// subsequent run get blocked. A new dir each run starts clean and loads
	// reliably (verified: fresh profiles load, reused flagged ones get blocked).
	const userDataDir = path.join(os.tmpdir(), 'puppeteer-profile-' + Date.now() + '-' + process.pid);
	
	// Prefer the system Chrome/Chromium over puppeteer's bundled build:
	// Cloudflare/DataDome fingerprint the browser binary + version, and a
	// mismatch between the real browser build and our UA is a detection signal
	const chromeCandidates = process.platform === 'win32'
		? [
			'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
			'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
			path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
		]
		: [
			'/usr/bin/google-chrome',
			'/usr/bin/google-chrome-stable',
			'/opt/google/chrome/chrome',
			'/usr/bin/chromium-browser',
			'/usr/bin/chromium',
			'/snap/bin/chromium',
		];
	const systemChrome = chromeCandidates.find(p => fs.existsSync(p));

	// headless:false needs a display (X11/Wayland). On a headless Linux
	// server with no DISPLAY, fall back to headless so launch doesn't crash.
	const hasDisplay = process.platform !== 'linux' || !!process.env.DISPLAY;
	const headless = !needsVisibleBrowser || !hasDisplay;

	const browser = await puppeteer.launch({
		headless: false,
		userDataDir,
		...(systemChrome ? { executablePath: systemChrome } : {}),
		args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-blink-features=AutomationControlled', '--profile-directory=Default', '--window-size=1920,1080', '--lang=en-US'],
		ignoreDefaultArgs: ['--enable-automation'],
		// Fail CDP calls (page.evaluate etc.) after 60s instead of the 180s
		// default, so a hung JS-heavy page doesn't stall the whole run
		protocolTimeout: 60000
	});

	try {
		const page = await browser.newPage();

		await page.setViewport({ width: 1920, height: 1080 });
		// Only spoof a UA when we can't confirm the real browser version.
		// A mismatched UA vs. actual Chromium build is a detection signal,
		// so let the system browser use its own (matching) UA when available.
		if (!systemChrome) {
			await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36');
		}

		// Inject stealth scripts to avoid bot detection.
		// NOTE: only patch navigator props - never replace window.chrome
		// wholesale, and DON'T override navigator.plugins with plain numbers:
		// some sites' JS iterates plugins as a real PluginArray and throws,
		// which halts client-side rendering (broke Benzinga's feed).
		await page.evaluateOnNewDocument(() => {
			Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
			Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
			Object.defineProperty(navigator, 'deviceMemory', { get: () => 8 });
			Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 });
		});

		for (const [key, url] of urlMap) {
			console.info(`  parse ${url}`);

			// Wrap each URL in its own try/catch: if one URL hangs or throws
			// (e.g. a JS-heavy page times out a CDP call), the remaining URLs
			// still get processed instead of aborting the whole run.
			try {

			let orgf = key;
			let dest = url;
			
			// For TheStreet, visit homepage first to get DataDome cookies
			if (/www\.thestreet\.com/.test(url)) {
				console.info('  Warming up DataDome cookies...');
				try {
					await page.goto('https://www.thestreet.com/', {waitUntil: 'networkidle2', timeout: 30000});
					await new Promise(r => setTimeout(r, 2000));
					console.info('  Cookies warmed up');
				} catch (e) {
					console.info('  Homepage warmup failed, continuing...');
				}
			}
			
			// Benzinga: navigate directly to the target URL. Testing showed
			// that a homepage warm-up navigation actually correlates with
			// Cloudflare blocking /latest, so we skip it here.
			
			// pcnt = number of pages to process for this URL (default 1).
			// Only TheStreet supports URL pagination (/page/N). Other sites
			// (Benzinga, CNBC, Yahoo) use "Load more" buttons instead, so we
			// stay on the first page and never append page numbers to the URL.
			const supportsUrlPagination = /www\.thestreet\.com/.test(url);
			const pageCount = supportsUrlPagination ? pcnt : 1;
			
			for (let i = 0; i < pageCount; i++) {
				let s = i + 1;
				if (supportsUrlPagination) {
					// TheStreet uses /page/N pattern
					dest = s > 1 ? `${url}/page/${s}` : url;
				} else {
					// Stay on the base URL - no pagination jumping
					dest = url;
				}

				// Benzinga renders article cards client-side after its data
				// fetches settle, so wait for network idle there; other sites
				// are fine with domcontentloaded.
				const isBenzinga = /www\.benzinga\.com/.test(url);
				const response = await page.goto(dest, {waitUntil: isBenzinga ? 'networkidle2' : 'domcontentloaded', timeout: 60000});

				// Wait a bit for JS to render (randomized, not a fixed delay)
				await sleep(rand(2500, 4500));

				// Benzinga: the feed renders client-side and can be slow.
				// Poll patiently for article cards WITHOUT reloading (reloading
				// repeatedly looks bot-like and triggers Cloudflare blocks).
				if (isBenzinga) {
					const cardCount = async () => page.evaluate(() =>
						document.querySelectorAll('.post-card-wrapper, [class*="post-card-feed"]').length
					).catch(() => 0);

					let cards = await cardCount();
					// Wait up to ~25s for the feed to hydrate, checking periodically
					for (let w = 0; w < 10 && cards === 0; w++) {
						await sleep(2500);
						cards = await cardCount();
					}
					if (cards > 0) {
						console.info(`  ✓ ${cards} article cards rendered`);
					} else {
						console.info('  ⚠️  article cards did not render (feed may be slow)');
					}
				}

				if (isBenzinga) {
					// Gentle human-like scroll only (the initial feed already has
					// plenty of cards; avoid aggressive clicking that trips Cloudflare)
					await humanScroll(page);
				} else if (/www\.cnbc\.com/.test(url)) {
					await clickLoadMoreCNBC(page);
				}

				let file = tmDir + orgf + s + '.html'
				let html = await page.content();

				// Detect anti-bot block pages (DataDome captcha OR Cloudflare
				// "Sorry, you have been blocked"). Retry with a reload + backoff
				// since these blocks are often transient/rate-based.
				const isBlocked = (h) =>
					h.length < 6000 &&
					(h.includes('captcha') || h.includes('Sorry, you have been blocked') || h.includes('Attention Required'));

				let attempt = 0;
				while (isBlocked(html) && attempt < 3) {
					attempt++;
					console.info(`  ⚠️  Blocked by anti-bot protection (attempt ${attempt}/3), reloading...`);
					await sleep(rand(4000, 8000));
					try {
						await page.reload({waitUntil: 'domcontentloaded', timeout: 45000});
						await sleep(rand(3000, 6000));
						html = await page.content();
					} catch (e) {
						console.info('  reload failed:', e.message);
						break;
					}
				}
				if (isBlocked(html)) {
					console.info('  ⚠️  Still blocked after retries, skipping this page');
				}
				fs.writeFileSync(file, html, 'utf8');

				const col_t = extractHtmlText(html, item[0]);
				const col_u = extractHtmlText(html, item[1]);
				const col_p = extractHtmlText(html, item[2]);
				const col_d = extractHtmlText(html, item[3]);
				console.info(`  parse ${col_t.length} ${col_u.length} ${col_p.length} ${col_d.length} entries`);

				let sql="";
				for (let j = 0; j < col_t.length; j++) {
					// Parse time: use current time if no time element found
					let pubt;
					const timeStr = col_d[j] || '';
					
					if (/www\.thestreet\.com/.test(url)) {
						// thestreet.com provides ISO datetime like "2026-12-12T18:07:00.000Z"
						// If empty, use current time
						pubt = timeStr ? getTimeAgoString(timeStr) : formatDate(new Date());
					} else if (/www\.cnbc\.com/.test(url)) {
						// CNBC: use fixed relative time
						pubt = getTimeAgoString('1m');
					} else if (/pressreach\.com/.test(url)) {
						// PressReach provides date strings like "December 18, 2026" (no time).
						// Use the parsed time when present; otherwise default to 12:00:00.
						const parsed = timeStr ? parseTimeString(timeStr) : null;
						const base = parsed || new Date();
						const hasTime = /\d{1,2}:\d{2}|ago/i.test(timeStr) || parseDuration(timeStr) !== null;
						if (!hasTime) {
							base.setHours(12, 0, 0, 0);
						}
						pubt = formatDate(base);
					} else {
						// Yahoo/Benzinga: relative time like "40m", "2 hours ago"
						// If empty, use current time
						pubt = timeStr ? getTimeAgoString(timeStr) : formatDate(new Date());
					}
					
					let news = col_t[j].replaceAll('"', '').replaceAll(',', '').replaceAll("'", '').replaceAll('\u2018', '');
					let pubs = col_p[j];
					let link = col_u[j];

					const find = link.match(/\d{7,}/);
					let   idns = find ? find[0].toString() : 'c' + generate9DigitId(link);

					if (/www\.cnbc\.com/.test(url)) pubs = 'cnbc';
					if (/www\.benzinga\.com/.test(url)){
						pubs = 'benzinga';
						idns = 'b' + idns.toString();
					}
					if (/www\.thestreet\.com/.test(url)) {
						pubs = 'thestreet';
						idns = 's' + idns.toString();
					}
					if (/pressreach\.com/.test(url)) {
						pubs = 'pressreach';
						idns = 'p' + idns.toString();
					}

					sql = sql + "INSERT OR IGNORE INTO newsdepot (idns, pubt, pubs, news, link) VALUES ('" + idns + "', '" + pubt + "', '" + pubs + "', '" + news + "', '" + link + "');\n"
					console.info('%s  %s',  String(j+1).padStart(2, '0'), news);
				}
				
				await new Promise((resolve) => setTimeout(resolve, 1000));
				file = orgf + s + '.sql'
				fs.writeFileSync(file, sql, 'utf8');

				try {
					// Feed the SQL file to sqlite3 via stdin. Avoids the
					// bash-only `&>/dev/null` redirect (breaks on Windows cmd
					// and on Ubuntu's dash /bin/sh). stdio:'ignore' silences
					// sqlite3's output on both platforms.
					execSync(`sqlite3 "${sqldb}"`, {
						input: fs.readFileSync(file),
						stdio: ['pipe', 'ignore', 'ignore'],
					});
					console.log("  info saved to db");
				} catch (error) {
					console.error('  error 0 ', error.status);
				}
			}

			} catch (error) {
				console.error(`  ⚠️  failed to parse ${url}: ${error.message}`);
			}
		}
	} catch (error) {
		console.error('  error 1 ', error);
	} finally {
		// Close the browser. Note: on Windows puppeteer kills the Chrome process
		// tree via taskkill; if some helper processes already exited it prints a
		// harmless "process could not be terminated" message. That is cosmetic
		// and does not affect the scraped data or the SQL output.
		try {
			if (browser.connected) {
				await browser.close();
			}
		} catch (e) {
			// ignore close errors (browser may have already exited)
		}
		// Clean up the per-run profile dir so temp doesn't accumulate
		try { fs.rmSync(userDataDir, {recursive: true, force: true}); } catch (e) {}
	}
}

/*
CREATE TABLE "newsdepot" ( 
"id" INTEGER PRIMARY KEY NOT NULL, 
"idns" TEXT NOT NULL UNIQUE, 
"pubt" TEXT NOT NULL, 
"pubs" TEXT NOT NULL, 
"news" TEXT NOT NULL UNIQUE, 
"link" TEXT NULL UNIQUE, 
"baro" INTEGER, 
"metr" INTEGER, 
"tick" TEXT, 
"word" TEXT, 
"mark" TEXT) STRICT

sqlite3 $SQLDB ".dump newsdepot" > 1
grep "^INSERT INTO" 1  > _insert.sql

cd D:\dev\traildepot\data
D:\dev\sqlite3.exe main.db < d:\2.sql

*/
