'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { keyFor, originFor, getConverted } = require('./delivery');

const OWNER = 'Conan-Arabic';
const REPO = 'Subtitles';
const INDEX_FILE = path.join(__dirname, '..', 'data', 'index.json');
const ALLOWED_EXT = /\.(?:ass|ssa|srt|vtt)$/i;
const MIN_EPISODE = 1;
const MAX_EPISODE = 2000;
// TheTVDB aired-order season lengths for Detective Conan (S01-S34).
// Individual sources can use different season numbering; for standard Stremio
// SxxExx IDs these counts convert season/episode to Japanese absolute number.
// Update the counts if the source's season grouping changes.
const SEASON_COUNTS = Object.freeze([
  28, 26, 28, 24, 28, 28, 31, 26, 35, 31,
  30, 38, 36, 37, 39, 25, 33, 42, 40, 40,
  35, 43, 39, 41, 83, 40, 38, 28, 40, 35,
  41, 39, 39, 33
]);
const ALLOWED_FOLDERS = new Map([
  ['1.Original', 'original'],
  ['2.Remastered', 'remastered'],
  ['3.Crunchyroll Remastered', 'crunchyroll'],
  ['4.Netflix Remastered', 'netflix'],
  ['7.Ai', 'ai']
]);

function episodeFromPath(filePath) {
  if (typeof filePath !== 'string' || !ALLOWED_EXT.test(filePath)) return null;
  const segments = filePath.split('/');
  const category = ALLOWED_FOLDERS.get(segments[0]);
  if (!category || segments.length < 2 || segments.some(s => !s || s === '.' || s === '..' || /[\\\x00-\x1f]/.test(s))) return null;
  const filename = segments.at(-1);

  // نقرأ رقم الحلقة بعد اسم المسلسل، لا دقة الفيديو أو سنة الإصدار.
  let match = filename.match(/(?:detective[ ._-]*conan|case[ ._-]*closed)[ ._-]*(?:(?:remastered|original|netflix|crunchyroll)[ ._-]*){0,3}(?:e(?:p(?:isode)?)?[ ._-]*)?0*(\d{1,4})(?=$|[ ._()\[\]~+\-]|v\d+\b)/i);
  if (!match) {
    // دعم أسماء الملفات التي تبدأ مباشرة برقم الحلقة.
    match = filename.match(/^(?:ep(?:isode)?[ ._-]*)?0*(\d{1,4})(?=[ ._\[(\-]|$)/i);
  }
  if (!match) return null;
  const episode = Number(match[1]);
  if (!Number.isSafeInteger(episode) || episode < MIN_EPISODE || episode > MAX_EPISODE) return null;
  return { episode, kind: category };
}

function buildIndexFromTree(tree, ref = 'main', generatedAt = new Date().toISOString()) {
  if (!Array.isArray(tree)) throw new TypeError('GitHub tree must be an array');
  const entries = {};
  for (const item of tree) {
    if (!item || item.type !== 'blob' || typeof item.path !== 'string') continue;
    const info = episodeFromPath(item.path);
    if (!info) continue;
    const key = String(info.episode);
    if (!entries[key]) entries[key] = [];
    if (!entries[key].some(row => row.path === item.path)) entries[key].push({ path: item.path, kind: info.kind });
  }
  for (const rows of Object.values(entries)) {
    rows.sort((a, b) => a.path.localeCompare(b.path, 'en'));
  }
  return { version: 1, source: 'github', generatedAt, ref, entries };
}

function loadIndex() {
  try {
    const index = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    if (index?.version !== 1 || !(/^(?:main|[a-f0-9]{40})$/i.test(index.ref || '')) || !index.entries || typeof index.entries !== 'object') {
      throw new Error('Invalid index schema');
    }
    return index;
  } catch (error) {
    console.error('Subtitle index unavailable:', error.message);
    return { version: 1, source: 'unavailable', generatedAt: null, ref: 'main', entries: {} };
  }
}

function validEpisode(n) { return Number.isSafeInteger(n) && n >= MIN_EPISODE && n <= MAX_EPISODE ? n : null; }
function filenameAbsoluteEpisode(filename) {
  if (typeof filename !== 'string' || filename.length > 1000) return null;
  const name = filename.split(/[\\/]/).at(-1);
  // S01E### beyond the first season is often an explicit absolute-order file.
  const absoluteSeason1 = /(?:^|[ ._\[-])S0*1[ ._-]*E0*(\d{1,4})(?=$|[ ._()\[\]\-])/i.exec(name);
  if (absoluteSeason1 && Number(absoluteSeason1[1])>SEASON_COUNTS[0] && !/\b(?:movie|ova|special)\b/i.test(name) && !/^(?:[ ._-]*(?:E|[-~+])[ ._-]*\d+)/i.test(name.slice(absoluteSeason1.index+absoluteSeason1[0].length))) return validEpisode(Number(absoluteSeason1[1]));
  // Other SxxExx labels are not absolute episode numbers.
  if (/\bS\d{1,3}[ ._-]*E\d+|\d+[ ._-]*x\d+/i.test(name)) return null;
  if (/\b(?:movie|ova|special)\b/i.test(name)) return null;
  const match = name.match(/(?:detective[ ._-]*conan|case[ ._-]*closed|meitantei[ ._-]*conan)[ ._-]*(?:(?:remastered|original|netflix|crunchyroll)[ ._-]*){0,3}(?:e(?:p(?:isode)?)?[ ._-]*)?0*(\d{1,4})(?=$|[ ._()\[\]~+\-]|v\d+\b)/i)
    || name.match(/(?:^|[ ._\[-])(?:ep|episode)[ ._-]*0*(\d{1,4})(?=$|[ ._()\[\]~+\-]|v\d+\b)/i);
  if (!match || /^(?:[ ._-]*(?:e(?:p)?[ ._-]*|[-~+][ ._-]*)\d{1,4}(?![\da-z]))/i.test(name.slice(match.index+match[0].length))) return null;
  const n=Number(match[1]);
  if (n>=1996 && n<=2000 && /\b(?:199[6-9]|2000)\b/.test(match[0])) return null;
  return validEpisode(n);
}
function resolveEpisode(requestId, filename='', mode='legacy') {
  if (typeof requestId !== 'string') return {episode:null, basis:'unsupported'};
  const imdb = /^tt0131179:(\d{1,3}):(\d{1,4})$/.exec(requestId);
  const anilist = /^anilist:235:(\d{1,4})$/.exec(requestId);
  if (!imdb && !anilist) return {episode:null,basis:'unsupported'};
  if (/\b(?:movie|ova|special)\b/i.test(filename)) return {episode:null,basis:'special-file'};
  if (anilist) return {episode:validEpisode(Number(anilist[1])),basis:'anilist-absolute'};
  const season=Number(imdb[1]), episode=Number(imdb[2]);
  if (!season || !episode) return {episode:null,basis:'invalid'};
  const fromFilename = filenameAbsoluteEpisode(filename);
  if (fromFilename !== null) return {episode:fromFilename,basis:'filename-absolute'};
  if (season===1 && (mode==='absolute' || episode>SEASON_COUNTS[0])) return {episode:validEpisode(episode),basis:'season1-absolute'};
  if (mode==='absolute' || (mode==='strict' && season>1)) return {episode:null,basis:'ambiguous-season'};
  if (season>SEASON_COUNTS.length || episode>SEASON_COUNTS[season-1]) return {episode:null,basis:'invalid-season'};
  const offset=SEASON_COUNTS.slice(0,season-1).reduce((a,b)=>a+b,0);
  return {episode:validEpisode(offset+episode),basis:'legacy-tvdb'};
}
function getEpisode(id,filename,mode) { return resolveEpisode(id,filename,mode).episode; }

function makeRawUrl(ref, filePath) {
  // حصر الملفات في GitHub وتشفير أجزاء المسار دون تغيير الامتداد.
  const encoded = filePath.split('/').map(encodeURIComponent).join('/');
  return `https://raw.githubusercontent.com/${OWNER}/${REPO}/${encodeURIComponent(ref)}/${encoded}`;
}

function labelFor(item) {
  const variants = {
    original: 'Original',
    remastered: 'Remastered',
    crunchyroll: 'Crunchyroll Remastered',
    netflix: 'Netflix Remastered',
    ai: 'AI'
  };
  const ext = path.extname(item.path).slice(1).toUpperCase();
  const base = path.basename(item.path);
  const credit = base.match(/\[([^\]]{1,48})\]/)?.[1];
  const readableCredit = credit ? ` · ${credit}` : '';
  return `العربية · ${variants[item.kind] || 'Conan'}${readableCredit} · ${ext}`;
}

function rank(item, filename) {
  const preferred = /netflix/i.test(filename || '') ? 'netflix'
    : /crunchyroll|\bcr\b/i.test(filename || '') ? 'crunchyroll'
    : /remaster|bluray|blu-ray/i.test(filename || '') ? 'remastered' : 'original';
  const order = ['original', 'remastered', 'crunchyroll', 'netflix', 'ai'];
  return (item.kind === preferred ? -10 : 0) + order.indexOf(item.kind);
}

function findSubtitles(index, id, filename = '', {origin='', mode='legacy', includeAI=false}={}) {
  const episode = getEpisode(id, filename, mode);
  if (!episode) return [];
  const items = index.entries[String(episode)];
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  const rows=items.filter(item=>item && episodeFromPath(item.path)?.episode===episode && episodeFromPath(item.path)?.kind===item.kind)
    .filter(item=>!seen.has(item.path)&&seen.add(item.path))
    .filter(item=>includeAI || item.kind!=='ai')
    .sort((a,b)=>(a.kind==='ai')-(b.kind==='ai')||rank(a,filename)-rank(b,filename)||a.path.localeCompare(b.path,'en'))
    .slice(0,25);
  const result=[];
  for(const item of rows){
    const key=keyFor(index.ref,item.path);
    const common={lang:'ara'};
    if(origin)result.push({...common,id:`conan-v2-${episode}-${key}-srt`,url:`${origin}/files/${key}.srt`,label:labelFor(item).replace(/ · [A-Z]+$/,' · SRT (TV)')});
    // Original kept as an independent fallback; ASS/SSA styling is intentionally preserved here.
    result.push({...common,id:`conan-v2-${episode}-${key}-raw`,url:makeRawUrl(index.ref,item.path),label:labelFor(item)+' (Original file)'});
  }
  return result;
}

function createHandler({ index = loadIndex(), manifest = require('../manifest.json'), fetcher=fetch,
  mode=process.env.EPISODE_MODE || 'legacy', includeAI=process.env.INCLUDE_AI==='1' } = {}) {
  const files=new Map();
  for(const [episode, rows] of Object.entries(index.entries)) for(const item of (Array.isArray(rows)?rows:[])) {
    const info=episodeFromPath(item?.path);
    if(info && String(info.episode)===episode && info.kind===item.kind && (includeAI||info.kind!=='ai')) files.set(keyFor(index.ref,item.path),item);
  }
  return async function handler(req, res) {
    let resource = null;
    try {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        send(res, 405, { error: 'Method not allowed' }, 'no-store', req.method);
        return;
      }
      if (typeof req.url !== 'string' || req.url.length > 4096) {
        send(res, 400, { error: 'Invalid URL' }, 'no-store', req.method);
        return;
      }
      const url = new URL(req.url, 'https://addon.local');
      const fileMatch=/^\/files\/([a-f0-9]{32})\.srt$/.exec(url.pathname);
      if(fileMatch){
        const item=files.get(fileMatch[1]);
        if(!item){send(res,404,{error:'Subtitle not found'},'no-store',req.method);return;}
        try {
          const body=await getConverted(fileMatch[1],makeRawUrl(index.ref,item.path),path.extname(item.path).slice(1),fetcher);
          res.statusCode=200;
          res.setHeader('Content-Type','application/x-subrip; charset=utf-8');
          res.setHeader('Content-Length',body.length);
          res.setHeader('Content-Disposition','inline; filename="conan.srt"');
          res.setHeader('Cache-Control','public, max-age=86400');
          res.end(req.method==='HEAD'?undefined:body);
        }catch(error){console.error('Subtitle conversion failed:',error.message);send(res,502,{error:'Subtitle temporarily unavailable or invalid'},'no-store',req.method);}
        return;
      }
      if(url.pathname==='/' ){send(res,200,{name:manifest.name,manifest:'/manifest.json',health:'/health'},'no-store',req.method);return;}
      if(url.pathname==='/resolve'){
        const id=url.searchParams.get('id')||'',filename=url.searchParams.get('filename')||'';
        const result=resolveEpisode(id,filename,mode);
        send(res,200,{...result,mode,available:result.episode?findSubtitles(index,id,filename,{mode,includeAI}).length:0},'no-store',req.method);return;
      }
      if (url.pathname === '/health' || url.pathname === '/ping') {
        const count = Object.keys(index.entries).length;
        send(res, files.size > 0 && index.source === 'github' ? 200 : 503, {
          status: files.size > 0 ? (index.source === 'github' ? 'ok' : 'degraded') : 'unavailable',
          version: manifest.version,
          indexSource: index.source,
          indexGeneratedAt: index.generatedAt,
          indexedEpisodes: count, indexedFiles: files.size, episodeMode: mode, includeAI
        }, 'no-store', req.method);
        return;
      }
      if (url.pathname === '/manifest.json') {
        send(res, 200, manifest, 'public, max-age=86400', req.method);
        return;
      }
      const match = /^\/(subtitles|stream|catalog|meta)\/(series|movie)\/([^/]+?)(?:\/([^/]+))?\.json$/.exec(url.pathname);
      if (!match) {
        send(res, 404, { error: 'Not found' }, 'no-store', req.method);
        return;
      }
      const id = decodeURIComponent(match[3]);
      resource = match[1];
      const fallback = { subtitles: { subtitles: [] }, stream: { streams: [] },
        catalog: { metas: [] }, meta: { meta: null } };
      if (resource !== 'subtitles' || match[2] !== 'series') {
        send(res, 200, fallback[resource], 'public, max-age=3600', req.method);
        return;
      }
      // يدعم وسيطات ستريميو في مقطع المسار أو في استعلام الرابط.
      const extra = match[4] ? new URLSearchParams(match[4]) : new URLSearchParams();
      const filename = extra.get('filename') || url.searchParams.get('filename') || '';
      const result = { subtitles: findSubtitles(index, id, filename, {origin:originFor(req),mode,includeAI}) };
      const cache = index.source === 'github'
        ? 'public, max-age=600'
        : 'public, max-age=60';
      send(res, 200, result, cache, req.method);
    } catch (error) {
      console.error('Request error:', error.message);
      if (res.headersSent) {
        if (!res.writableEnded) res.end();
        return;
      }
      const fallback = resource === 'stream' ? { streams: [] }
        : resource === 'meta' ? { meta: null }
        : resource === 'catalog' ? { metas: [] }
        : resource === 'subtitles' ? { subtitles: [] }
        : { error: 'Bad request' };
      send(res, resource ? 200 : 400, fallback, 'no-store', req.method);
    }
  };
}

function send(res, status, payload, cache, method) {
  res.statusCode = status;
  res.setHeader('Cache-Control', cache);
  if (method === 'HEAD') res.end();
  else res.end(JSON.stringify(payload));
}

module.exports = {
  episodeFromPath, buildIndexFromTree, loadIndex, filenameAbsoluteEpisode,
  getEpisode, resolveEpisode, makeRawUrl, findSubtitles, createHandler
};
