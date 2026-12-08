'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const http=require('node:http');
const {episodeFromPath,buildIndexFromTree,getEpisode,resolveEpisode,filenameAbsoluteEpisode,findSubtitles,createHandler}=require('../lib/core');
const rem='2.Remastered/Detective Conan Remastered - 0271 [Variom_] .ass';
const orig='1.Original/Detective Conan - 0271 [Team].ass';
const srt='1.Original/Detective Conan - 0272 [Team].srt';
const ai='7.Ai/اَلْعَرَبِيَّةُ/Detective Conan - 0271.srt';
const fakeIndex=buildIndexFromTree([rem,orig,srt,ai,rem,'5.Movies/Detective Conan - 0271.ass','1.Original/../0271.ass'].map(path=>({type:'blob',path})), 'a'.repeat(40));
const ass='[Script Info]\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.25,Default,,0,0,0,,{\\i1}مرحبًا، كونان!\\Nكيف حالك؟';
test('index filters and deduplicates',()=>{
 assert.deepEqual(episodeFromPath(rem),{episode:271,kind:'remastered'});
 assert.equal(episodeFromPath('5.Movies/Detective Conan - 0271.ass'),null);
 assert.equal(episodeFromPath('1.Original/../0271.ass'),null);
 assert.equal(episodeFromPath('1.Original/Detective Conan 1080p.ass'),null);
 assert.deepEqual(episodeFromPath('1.Original/Detective Conan - 0271v2.ass'),{episode:271,kind:'original'});
 assert.equal(fakeIndex.entries['271'].length,3);
});
test('original mapping preserved; ambiguity is explicit in strict mode',()=>{
 assert.equal(getEpisode('tt0131179:1:271'),271);
 assert.equal(getEpisode('anilist:235:793'),793);
 assert.equal(getEpisode('tt9999999:1:271','Detective Conan 271.mkv'),null);
 assert.equal(getEpisode('tt0131179:3:12'),66);
 assert.equal(getEpisode('tt0131179:3:12','','strict'),null);
 assert.equal(getEpisode('tt0131179:3:12','Detective.Conan.E271.1080p.mkv','strict'),271);
 assert.equal(getEpisode('tt0131179:4:1'),83);
 assert.equal(getEpisode('tt0131179:0:5'),null);
 assert.equal(getEpisode('tt0131179:2:27'),null);
 assert.equal(getEpisode('anilist:235:271','Detective Conan 270.mkv'),271);
 assert.equal(getEpisode('tt0131179:1:271','Detective Conan Movie 27.mkv'),null);
 assert.equal(resolveEpisode('tt0131179:3:12').basis,'legacy-tvdb');
});
test('filename parsing rejects quality, dates, seasonal and multi-episode numbers',()=>{
 for(const name of ['Detective Conan 1080p.mkv','Detective Conan 1996.mkv','Detective Conan S03E12.mkv','Detective Conan - 271-272.mkv','Detective Conan - 271+272.mkv','Detective Conan Movie 27.mkv'])assert.equal(filenameAbsoluteEpisode(name),null,name);
 for(const name of ['[Team] Detective Conan - 0271 [1080p].mkv','Case.Closed.E271.720p.mkv','Detective Conan Remastered - 0271.mkv','Meitantei Conan - 0271.mkv','EP271.mkv','Detective Conan - S01E0271.mkv','Detective Conan - 0271v2.mkv'])assert.equal(filenameAbsoluteEpisode(name),271,name);
});
test('TV SRT first, original styling fallback, AI opt-in, stable IDs',()=>{
 const a=findSubtitles(fakeIndex,'tt0131179:1:271','Remastered.1080p.mkv',{origin:'https://example.com'});
 assert.equal(a.length,4);
 assert.match(a[0].label,/Remastered.*SRT/);assert.match(a[0].url,/\/files\/[a-f0-9]{32}\.srt$/);
 assert.match(a[1].url,/raw\.githubusercontent\.com/);assert.match(a[1].url,/%20\.ass$/);
 assert.equal(new Set(a.map(x=>x.id)).size,a.length);assert.ok(a.every(x=>x.lang==='ara'));
 assert.equal(findSubtitles(fakeIndex,'tt0131179:1:271','',{origin:'https://example.com',includeAI:true}).length,6);
 assert.equal(findSubtitles(fakeIndex,'tt0131179:1:500').length,0);
});
test('live HTTP manifest, subtitle conversion, MIME, CORS, routes and errors',async()=>{
 let calls=0;
 const fetcher=async url=>{calls++;assert.match(url,/^https:\/\/raw\.githubusercontent\.com\/Conan-Arabic\/Subtitles\//);if(url.endsWith('.srt'))return new Response('unavailable',{status:404});return new Response(ass);};
 const server=http.createServer(createHandler({index:fakeIndex,fetcher,includeAI:false}));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
 try{
  const manifest=await fetch(base+'/manifest.json');assert.equal(manifest.status,200);assert.equal(manifest.headers.get('access-control-allow-origin'),'*');assert.equal((await manifest.json()).resources.length,1);
  const result=await (await fetch(base+'/subtitles/series/tt0131179:1:271.json')).json();assert.equal(result.subtitles.length,4);
  const url=result.subtitles[0].url;assert.ok(url.startsWith(base));
  const responses=await Promise.all([fetch(url),fetch(url)]);for(const r of responses){assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/application\/x-subrip/);assert.equal(r.headers.get('access-control-allow-origin'),'*');assert.match(await r.text(),/مرحبًا، كونان!\r\nكيف حالك؟/);}
  assert.equal(calls,1);const head=await fetch(url,{method:'HEAD'});assert.equal(head.status,200);assert.equal(await head.text(),'');assert.equal(calls,1);
  assert.equal((await fetch(base+'/files/'+ 'f'.repeat(32)+'.srt')).status,404);
  const bad=(await(await fetch(base+'/subtitles/series/tt0131179:1:272.json')).json()).subtitles[0].url;assert.equal((await fetch(bad)).status,502);
  const extra=await(await fetch(base+'/subtitles/series/tt0131179:3:12/filename=Detective.Conan.E271.1080p.mkv&videoSize=900.json')).json();assert.equal(extra.subtitles.length,4);
  assert.equal((await(await fetch(base+'/subtitles/series/tt0131179:3:12.json?filename=Detective.Conan.E271.1080p.mkv')).json()).subtitles.length,4);
  assert.deepEqual(await(await fetch(base+'/stream/series/tt0131179:1:271.json')).json(),{streams:[]});
  assert.equal((await fetch(base+'/health')).status,200);
  assert.equal((await(await fetch(base+'/resolve?id=tt0131179:3:12')).json()).episode,66);
  assert.equal((await fetch(base+'/manifest.json',{method:'OPTIONS'})).status,204);
  assert.equal((await fetch(base+'/subtitles/series/%ZZ.json')).status,400);
  assert.equal((await fetch(base+'/manifest.json',{method:'POST'})).status,405);
 }finally{await new Promise(r=>server.close(r));}
});
