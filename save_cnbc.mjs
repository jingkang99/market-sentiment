#!/usr/bin/env node

import {parseNewsTitle} from './commonlib.mjs';

const args = process.argv.slice(2);
const pcnt = args[0] ?? 1 ;

const urlMap = new Map();
urlMap.set('_cb', 'https://www.cnbc.com/stocks/');

const title = '//a[contains(@class, "Card-title")]//text()';
const ulink = '//a[contains(@class, "Card-title")]//@href';
const publr = '//a[contains(@class, "Card-title")]//@href';
const ptime = '//a[contains(@class, "Card-title")]//@href';

const item = [title, ulink, publr, ptime];

parseNewsTitle(urlMap, pcnt, item);
