#!/usr/bin/env node

import {parseNewsTitle} from './commonlib.mjs';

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

const item = [title, ulink, publr, ptime];

parseNewsTitle(urlMap, pcnt, item);
