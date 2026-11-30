#!/usr/bin/env node

import {extractHtmlText, getTimeAgoString} from './commonlib.mjs';

import fs from 'fs';
import path from 'path';
import puppeteer from 'puppeteer';

const args = process.argv.slice(2);
const pcnt = args[0] ?? 1 ;

const urlMap = new Map();
urlMap.set('_pl', 'https://finance.yahoo.com/topic/latest-news/');
urlMap.set('_pm', 'https://finance.yahoo.com/topic/stock-market-news/');
urlMap.set('_po', 'https://finance.yahoo.com/topic/yahoo-finance-originals/');
urlMap.set('_pp', 'https://finance.yahoo.com/topic/premium-news/');
urlMap.set('_pt', 'https://finance.yahoo.com/topic/tech/');
urlMap.set('_pe', 'https://finance.yahoo.com/economy/');

const title = '//ul//div[contains(@class, "title-row")]//h3/text()';
const ulink = '//ul//div[contains(@class, "title-row")]//a/@href';
const publr = '//ul//span[contains(@class, "publishing ")]//span[contains(@class, "publisher")]//text()';
const ptime = '//ul//span[contains(@class, "publishing ")]//span[contains(@class, "published-date")]//text()';

(async () => {
	const browser = await puppeteer.launch({
		headless: true,
		args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-blink-features=AutomationControlled']
	});

	let a, b, c, d;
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
				//console.log('  status:', response.status());
				//await page.screenshot({ path: 'page.png', fullPage: true });

				let file = orgf + s + '.html'
				const html = await page.content();
				fs.writeFileSync(file, html, 'utf8');

				const col_t = extractHtmlText(html, title);
				const col_u = extractHtmlText(html, ulink);
				const col_p = extractHtmlText(html, publr);
				const col_d = extractHtmlText(html, ptime);

				a = col_t.length;
				b = col_u.length;
				c = col_p.length;
				d = col_d.length;
				console.info(`  parse ${a} ${b} ${c} ${d} entries`);

				for (let j = 0; j < col_t.length; j++) {
					let date = getTimeAgoString(col_d[j].slice(0, 3));
					console.info('%s  %s   %s   %s',  (j+1), date, col_p[j].slice(0, 16), col_t[j]);
				}
				await new Promise((resolve) => setTimeout(resolve, 1000));
			}
		}
	} catch (error) {
		console.error('error:', error);
	} finally {
		await browser.close();
	}
})();
