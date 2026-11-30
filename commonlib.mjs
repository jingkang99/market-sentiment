import { JSDOM, VirtualConsole } from 'jsdom';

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