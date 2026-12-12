#!/usr/bin/env node

import {parseNewsTitle} from './commonlib.mjs';

const args = process.argv.slice(2);
const pcnt = parseInt(args[0]) || 200; // Default 200 pages

const urlMap = new Map();
urlMap.set('_ss', 'https://www.thestreet.com/investing/stocks');

// XPaths for extracting news data from card elements
const title = '//div[contains(@class, "card__content")]//a[contains(@class, "card__title-link")]//text()';
const ulink = '//div[contains(@class, "card__content")]//a[contains(@class, "card__title-link")]/@href';
const publr = '//div[contains(@class, "card__content")]//span[contains(@class, "cardMetadata")]//text()';
const ptime = '//div[contains(@class, "card__content")]//time/@datetime';

const item = [title, ulink, publr, ptime];

parseNewsTitle(urlMap, pcnt, item);