#!/usr/bin/env node

import { extractHtmlText, scrollToBottom, getTimeAgoString } from './commonlib.mjs';

import fs from 'fs';
import path from 'path';
import puppeteer from 'puppeteer';

const args = process.argv.slice(2);
const pcnt = args[0] ?? 1 ;

const urlMap = new Map();
urlMap.set('_bl', 'https://www.benzinga.com/latest');
//urlMap.set('_bt', 'https://www.benzinga.com/topic/technology-stocks');
//urlMap.set('_bp', 'https://www.benzinga.com/politics');
//urlMap.set('_bh', 'https://www.benzinga.com/general/health-care');

const title = '//div[contains(@class, "post-card-text")]//span[contains(@class, "inline")]//text()';
const ulink = '//div[contains(@class, "post-card-text")]//a/@href';
const publr = '//div[contains(@class, "post-card-text")]//a/@href';
const ptime = '//div[contains(@class, "post-card-article-link")]//span[contains(@class, "post-elapsed")]//text()';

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
					//5 minutes, 45 minutes ago, 2 hours ago, 10 hours 
					let d1 = col_d[j].slice(0, 4).replaceAll(' ', '').slice(0, 3);
					d1 = d1.replaceAll('i', '').replaceAll('o', '').replaceAll('a', '');
					let dd = getTimeAgoString(d1);

					let uu = col_p[j].replaceAll('https://www.', '').slice(0, 16).replaceAll('.com', '');
					console.info('%s  %s   %s   %s',  (j+1), dd, uu, col_t[j]);
				}
			}
		}
	} catch (error) {
		console.error('error:', error);
	} finally {
		await browser.close();
	}
})();
