import { execSync } from 'child_process';
import { JSDOM, VirtualConsole } from 'jsdom';

import fs from 'fs';
import path from 'path';
import puppeteer from 'puppeteer';

const sqldb='/opt/trailbase/traildepot/data/main.db';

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
  return formatDate(timeAgo(input, now));
}

// ---- DOM
export function extractHtmlText(html, regex) {
	const virtualConsole = new VirtualConsole();
	virtualConsole.forwardTo(console, { jsdomErrors: "none" });

    const { document } = new JSDOM(html, { virtualConsole }).window;

    const result = document.evaluate(
        regex,
        document,
        null,
        document.defaultView.XPathResult.ANY_TYPE,
        null
    );

    const reslt = [];
    let node = result.iterateNext();
    while (node) {
        reslt.push(node.textContent.trim());
        node = result.iterateNext();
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

export async function parseNewsTitle(urlMap, pcnt, item){
	const browser = await puppeteer.launch({
		headless: true,
		args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-blink-features=AutomationControlled']
	});

	try {
		const page = await browser.newPage();

		await page.setViewport({ width: 1920, height: 1080 });
		await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36');

		for (const [key, url] of urlMap) {
			console.info(`  parse ${url}`);

			let orgf = key;
			let dest = url;
			for (let i = 0; i < pcnt; i++) {
				let s = i + 1;
				s > 1 ?  dest = url + s : dest = url;

				const response = await page.goto(dest, {waitUntil: 'domcontentloaded', timeout: 10000});
				
				if (/www\.benzinga\.com/.test(url)) {
					for (let p = 1; p <= 10; p++) {
						await scrollToBottom(page);
						await new Promise((resolve) => setTimeout(resolve, 1000));
					}
					try {
						for (let p = 1; p <= 5; p++) {
							await page.locator('div ::-p-text(Load more)').click();
							await new Promise((resolve) => setTimeout(resolve, 1000));
						}
					} catch (error) {
						console.info("  no load more found")
					}
				}

				let file = orgf + s + '.html'
				const html = await page.content();
				fs.writeFileSync(file, html, 'utf8');

				const col_t = extractHtmlText(html, item[0]);
				const col_u = extractHtmlText(html, item[1]);
				const col_p = extractHtmlText(html, item[2]);
				const col_d = extractHtmlText(html, item[3]);
				console.info(`  parse ${col_t.length} ${col_u.length} ${col_p.length} ${col_d.length} entries`);

				let sql="";
				for (let j = 0; j < col_t.length; j++) {
					//5 minutes, 45 minutes ago, 2 hours ago, 10 hours 
					let d1 = col_d[j].slice(0, 4).replaceAll(' ', '').slice(0, 3);
					d1 = d1.replaceAll('i', '').replaceAll('o', '').replaceAll('a', '');

					let pubt = getTimeAgoString(d1);
					let news = col_t[j].replaceAll('"', '').replaceAll(',', '').replaceAll(`'`, '').replaceAll(`‘`, '');
					let pubs = col_p[j];
					let link = col_u[j];

					if (/www\.benzinga\.com/.test(url)) {
						pubs = 'benzinga';
					}

					const find = col_u[j].match(/\d{7,}/);
					const idns = find ? find[0] : null;

					sql = sql + `INSERT OR IGNORE INTO newsdepot (idns, pubt, pubs, news, link) VALUES ('${idns}', '${pubt}', '${pubs}', '${news}', '${link}');\n`
					console.info('%s  %s',  String(j+1).padStart(2, '0'), news);
				}
				await new Promise((resolve) => setTimeout(resolve, 1000));
				file = orgf + s + '.sql'
				fs.writeFileSync(file, sql, 'utf8');

				try {
					const output = execSync(`sqlite3 ${sqldb} < ${file} &>/dev/null `, { encoding: 'utf8' });
					console.log("  info saved to db");
				} catch (error) {
					console.error('  error:', error.status);
				}
			}
		}
	} catch (error) {
		console.error('error:', error);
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
