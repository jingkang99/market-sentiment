#!/usr/bin/env node

import {parseNewsTitle} from './commonlib.mjs';

const args = process.argv.slice(2);
const pcnt = args[0] ?? 1 ;

const urlMap = new Map();
urlMap.set('_bl', 'https://www.benzinga.com/latest');
//urlMap.set('_bt', 'https://www.benzinga.com/topic/technology-stocks');
//urlMap.set('_bp', 'https://www.benzinga.com/politics');
//urlMap.set('_bh', 'https://www.benzinga.com/general/health-care');

const title = '//div[contains(@class, "post-card-text")]//div[contains(@class, "post-card-title")]//text()';
const ulink = '//a[contains(@class, "post-card-article-link")]/@href';
const publr = '//div[contains(@class, "post-card-text")]//span[contains(@class, "post-teaser")]//text()';
const ptime = '//span[contains(@class, "post-elapsed")]//text()';

const item = [title, ulink, publr, ptime];

parseNewsTitle(urlMap, pcnt, item);