#!/usr/bin/env node

import {parseNewsTitle} from './commonlib.mjs';

const args = process.argv.slice(2);
const pcnt = args[0] ?? 1 ;

const urlMap = new Map();
urlMap.set('_rl', 'https://pressreach.com/');

const title = '//a[contains(@class, "post-title")]//text()';
const ulink = '//a[contains(@class, "post-title")]/@href';
const publr = '//a[contains(@class, "post-title")]/@href';
const ptime = '//span[contains(@class, "post-date")]//text()';

const item = [title, ulink, publr, ptime];

parseNewsTitle(urlMap, pcnt, item);