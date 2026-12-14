import { execSync } from 'child_process';
import { JSDOM, VirtualConsole } from 'jsdom';

import fs from 'fs';
import path from 'path';
import puppeteer from 'puppeteer';
import { createHash } from 'crypto';
import process from 'process';

const sqldb = '/opt/trailbase/traildepot/data/main.db';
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
  
  // Try absolute date format like "Aug 18, 2026" or "Dec 12, 2026"
  const dateMatch = input.match(/([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})/);
  if (dateMatch) {
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const month = months.indexOf(dateMatch[1]);
    if (month >= 0) {
      const d = new Date(parseInt(dateMatch[3]), month, parseInt(dateMatch[2]));
      if (!isNaN(d.getTime())) return d;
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

export async function parseNewsTitle(urlMap, pcnt, item){
	// Check if any URL is thestreet.com (requires headless: false for DataDome bypass)
	const needsVisibleBrowser = Array.from(urlMap.values()).some(url => /www\.thestreet\.com/.test(url));
	
	const browser = await puppeteer.launch({
		headless: !needsVisibleBrowser, // false for thestreet, true for others
		userDataDir: path.join(process.env.TEMP || 'C:\\Users\\' + process.env.USERNAME, 'puppeteer-profile'),
		args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-blink-features=AutomationControlled', '--disable-dev-shm-usage'],
		ignoreDefaultArgs: ['--enable-automation']
	});

	try {
		const page = await browser.newPage();

		await page.setViewport({ width: 1920, height: 1080 });
		await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');

		// Inject stealth scripts to avoid bot detection
		await page.evaluateOnNewDocument(() => {
			Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
			Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
			Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
			window.chrome = { runtime: {} };
			
			// Add more realistic browser properties
			Object.defineProperty(navigator, 'deviceMemory', { get: () => 8 });
			Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 });
		});

		// Block heavy media/ads if you only want article/market DOM updates faster
		await page.setRequestInterception(true);
		page.on('request', (req) => {
			const type = req.resourceType();
			if (['image', 'media', 'font'].includes(type)) {
				// req.abort();
			} else {
				req.continue();
			}
		});

		for (const [key, url] of urlMap) {
			console.info(`  parse ${url}`);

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
			
			// pcnt = target number of entries (news items) to collect for this URL
			// Keep paginating until we've collected at least pcnt entries or run out of pages
			let totalCollected = 0;
			let maxPages = 50; // Safety limit to prevent infinite loops
			
			for (let i = 0; i < maxPages; i++) {
				// Stop if we've collected enough entries
				if (totalCollected >= pcnt) {
					console.info(`  ✓ Collected ${totalCollected} entries (target: ${pcnt}), stopping`);
					break;
				}
				
				let s = i + 1;
				// Build pagination URL based on site pattern
				if (/www\.thestreet\.com/.test(url)) {
					// TheStreet uses /page/N pattern
					dest = s > 1 ? `${url}/page/${s}` : url;
				} else {
					// Other sites append number directly
					dest = s > 1 ? url + s : url;
				}

				const response = await page.goto(dest, {waitUntil: 'domcontentloaded', timeout: 45000});

				// Wait a bit for JS to render
				await new Promise(r => setTimeout(r, 3000));

				if (/www\.benzinga\.com/.test(url)) {
					await autoScrollToBottom(page);
					try {
						for (let p = 1; p <= 5; p++) {
							await page.locator('div ::-p-text(Load more)').click();
							await new Promise((resolve) => setTimeout(resolve, 1000));
						}
					} catch (error) {
						console.info("  no load more found")
					}
				} else if (/www\.cnbc\.com/.test(url)) {
					await clickLoadMoreCNBC(page);
				}

				let file = tmDir + orgf + s + '.html'
				const html = await page.content();
				fs.writeFileSync(file, html, 'utf8');

				// Check if blocked by DataDome
				if (html.length < 5000 && html.includes('captcha')) {
					console.info('  ⚠️  Blocked by anti-bot protection, retrying...');
					await new Promise(r => setTimeout(r, 5000));
					const retryHtml = await page.content();
					if (retryHtml.length > 5000) {
						fs.writeFileSync(file, retryHtml, 'utf8');
					}
				}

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

					sql = sql + "INSERT OR IGNORE INTO newsdepot (idns, pubt, pubs, news, link) VALUES ('" + idns + "', '" + pubt + "', '" + pubs + "', '" + news + "', '" + link + "');\n"
					console.info('%s  %s',  String(j+1).padStart(2, '0'), news);
				}
				
				// Update collected count after processing this page
				totalCollected += col_t.length;
				
				await new Promise((resolve) => setTimeout(resolve, 1000));
				file = orgf + s + '.sql'
				fs.writeFileSync(file, sql, 'utf8');

				try {
					const output = execSync(`sqlite3 ${sqldb} < ${file} &>/dev/null `, { encoding: 'utf8' });
					console.log("  info saved to db");
				} catch (error) {
					console.error('  error 0 ', error.status);
				}
			}
		}
	} catch (error) {
		console.error('  error 1 ', error);
	} finally {
		await browser.close();
	}
}

/*
CREATE TABLE "newsdepot" (
    "id" INTEGER PRIMARY KEY NOT NULL,
    "idns" TEXT NOT NULL UNIQUE,
    "pubt" TEXT NOT NULL,
    "pubs" TEXT NOT NULL,
    "news" TEXT NOT NULL,
    "link" TEXT NULL,
    "baro" TEXT NULL,
    "keyw" TEXT NULL,
    "ners" TEXT NULL
) STRICT;

INSERT INTO newsdepot (idns, pubt, pubs, news, link) VALUES ('083558184', '11/30', 'yahoo', 'news1', 'https://url1');
INSERT INTO newsdepot (idns, pubt, pubs, news, link) VALUES ('077777777', '12/30', 'googe', 'news2', 'https://url8');

sqlite3 /opt/trailbase/traildepot/data/main.db < 1.sql

show all news titles
cut -c 73- *.sql | awk -F"', '" '{print $1, $4}'
*/