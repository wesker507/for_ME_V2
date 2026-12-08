'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {decodeSubtitle,timeMs,assText,toSrt}=require('../lib/subtitles');
const buf=s=>Buffer.from(s,'utf8');
test('Arabic UTF-8, UTF-8 BOM, UTF-16LE and Windows-1256',()=>{
 assert.equal(decodeSubtitle(buf('\uFEFFمرحبا')),'مرحبا');
 assert.equal(decodeSubtitle(Buffer.concat([Buffer.from([255,254]),Buffer.from('مرحبا','utf16le')])),'مرحبا');
 assert.equal(decodeSubtitle(Buffer.from([0xe3,0xd1,0xcd,0xc8,0xc7])),'مرحبا');
});
test('ASS tags, commas, hard line breaks, punctuation, drawings and timing',()=>{
 const input='[Script Info]\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.01,0:00:03.25,Default,,0,0,0,,{\\an8\\i1}أهلًا، كونان!\\Nكيف حالك؟\nDialogue: 0,0:00:04.00,0:00:05.00,Default,,0,0,0,,{\\p1}m 0 0 l 1 1{\\p0}';
 assert.equal(toSrt(buf(input),'ass'),'1\r\n00:00:01,010 --> 00:00:03,250\r\nأهلًا، كونان!\r\nكيف حالك؟\r\n\r\n');
 assert.equal(assText('{\\p1}m 0 0{\\p0}نص'),'نص');
});
test('SSA custom format and hour-long timestamps',()=>{
 const input='[Events]\nFormat: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: Marked=0,1:01:02.3,1:01:04.09,Default,,0,0,0,,نص';
 assert.match(toSrt(buf(input),'ssa'),/01:01:02,300 --> 01:01:04,090/);
});
test('VTT comments, identifiers, settings and plain text',()=>{
 const input='WEBVTT\n\nNOTE do not show\nhello\n\nfoo\n01:02.000 --> 01:03.200 align:start\n<c.ar>مرحبًا</c> &amp; أهلاً\n';
 assert.match(toSrt(buf(input),'vtt'),/00:01:02,000 --> 00:01:03,200\r\nمرحبًا & أهلاً/);
});
test('SRT invalid cues removed; sorted and deduplicated; no styling markup',()=>{
 const input='9\n00:00:04,000 --> 00:00:05,000\n<b>ثاني</b>\n\n4\n00:00:01,000 --> 00:00:02,000\nأول\n\n6\n00:00:01,000 --> 00:00:02,000\nأول\n\n7\n00:00:06,000 --> 00:00:05,000\nخاطئ';
 const out=toSrt(buf(input),'srt');assert.equal(out,'1\r\n00:00:01,000 --> 00:00:02,000\r\nأول\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,000\r\nثاني\r\n\r\n');
});
test('rejects HTML, empty, garbage and invalid timestamps',()=>{
 for(const x of ['<!DOCTYPE html>','<html>error</html>','','random'])assert.throws(()=>toSrt(buf(x),'srt'));
 assert.ok(Number.isNaN(timeMs('00:61:00.000')));assert.ok(Number.isNaN(timeMs('abc')));
});
