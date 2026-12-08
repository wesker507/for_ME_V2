'use strict';
const MAX_BYTES = 4 * 1024 * 1024;
function decodeSubtitle(bytes) {
  const b = Buffer.from(bytes);
  if (b.length > MAX_BYTES) throw Error('Subtitle too large');
  let text;
  if (b[0] === 0xff && b[1] === 0xfe) text = new TextDecoder('utf-16le').decode(b);
  else if (b[0] === 0xfe && b[1] === 0xff) text = new TextDecoder('utf-16be').decode(b);
  else {
    try { text = new TextDecoder('utf-8', {fatal:true}).decode(b); }
    catch { text = new TextDecoder('windows-1256').decode(b); }
  }
  if (/\x00/.test(text) || !text.trim() || /^\s*<(?:!doctype|html|\?xml)/i.test(text)) throw Error('Invalid subtitle content');
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}
function timeMs(value) {
  const m = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/.exec(value.trim());
  if (!m || +m[2] >= 60 || +m[3] >= 60) return NaN;
  return ((+(m[1]||0)*60 + +m[2])*60 + +m[3])*1000 + Number(m[4].padEnd(3,'0'));
}
function stamp(ms) {
  const pad = (n,d=2) => String(n).padStart(d,'0');
  return `${pad(Math.floor(ms/3600000))}:${pad(Math.floor(ms/60000)%60)}:${pad(Math.floor(ms/1000)%60)},${pad(ms%1000,3)}`;
}
function cleanPlain(text) {
  // Remove markup, not the Arabic letters, punctuation, or direction marks.
  return text.replace(/<\/?(?:i|b|u|s|font|c|v|lang|ruby|rt)(?:[ .][^>]*|\.[^>]*)?>/gi,'')
    .replace(/<\d{1,2}:\d{2}(?::\d{2})?\.\d{3}>/g,'')
    .replace(/&(?:amp|lt|gt|nbsp|lrm|rlm);/g, x => ({'&amp;':'&','&lt;':'<','&gt;':'>','&nbsp;':' ','&lrm;':'\u200e','&rlm;':'\u200f'})[x])
    .split('\n').map(x=>x.trim()).filter(Boolean).join('\n');
}
function assText(text) {
  let drawing = false, result = '', cursor = 0;
  for (const match of text.matchAll(/\{[^}]*\}/g)) {
    if (!drawing) result += text.slice(cursor, match.index);
    const block = match[0];
    for (const tag of block.matchAll(/\\p(\d+)|\\r(?:[^\\}]*)/gi)) drawing = tag[1] === undefined ? false : +tag[1] !== 0;
    cursor = match.index + block.length;
  }
  if (!drawing) result += text.slice(cursor);
  return cleanPlain(result.replace(/\\[Nn]/g,'\n').replace(/\\h/g,' '));
}
function splitFields(line, count) {
  const fields=[]; let offset=0;
  for (let i=1;i<count;i++) { const j=line.indexOf(',',offset); if(j<0)return null; fields.push(line.slice(offset,j)); offset=j+1; }
  fields.push(line.slice(offset)); return fields;
}
function assCues(text) {
  let events=false, format=null; const cues=[];
  for (const line of text.split('\n')) {
    if (/^\s*\[.*\]\s*$/.test(line)) {events=/^\s*\[Events\]\s*$/i.test(line); format=null; continue;}
    if (!events) continue;
    const f=/^\s*Format\s*:\s*(.*)$/i.exec(line);
    if(f){format=f[1].split(',').map(s=>s.trim().toLowerCase());continue;}
    const d=/^\s*Dialogue\s*:\s*(.*)$/i.exec(line);
    if(!d)continue;
    const columns=format || ['layer','start','end','style','name','marginl','marginr','marginv','effect','text'];
    if(columns.at(-1)!=='text')continue;
    const row=splitFields(d[1],columns.length); if(!row)continue;
    cues.push({start:timeMs(row[columns.indexOf('start')]||''),end:timeMs(row[columns.indexOf('end')]||''),text:assText(row.at(-1))});
  }
  return cues;
}
function timedCues(text) {
  const cues=[];
  for(const block of text.split(/\n[ \t]*\n+/)) {
    const lines=block.split('\n');
    if(/^\s*(?:NOTE(?:\s|$)|STYLE\s*$|REGION\s*$)/.test(lines[0]))continue;
    const i=lines.findIndex(line=>/^\s*(?:\d{1,3}:)?\d{1,2}:\d{2}[.,]\d{1,3}\s*-->/.test(line));
    if(i<0)continue;
    const match=/^\s*(\S+)\s*-->\s*(\S+)/.exec(lines[i]);
    if(match)cues.push({start:timeMs(match[1]),end:timeMs(match[2]),text:cleanPlain(lines.slice(i+1).join('\n'))});
  }
  return cues;
}
function toSrt(bytes, ext) {
  const text=decodeSubtitle(bytes);
  const cues=(/^(ass|ssa)$/i.test(ext) ? assCues(text) : timedCues(text))
    .filter(c=>Number.isFinite(c.start)&&Number.isFinite(c.end)&&c.start>=0&&c.end>c.start&&c.text)
    .sort((a,b)=>a.start-b.start||a.end-b.end);
  if(!cues.length)throw Error('No valid subtitle cues');
  const seen=new Set();
  return cues.filter(c=>{const k=JSON.stringify(c);if(seen.has(k))return false;seen.add(k);return true;})
    .map((c,i)=>`${i+1}\r\n${stamp(c.start)} --> ${stamp(c.end)}\r\n${c.text.replace(/\n/g,'\r\n')}\r\n`).join('\r\n')+'\r\n';
}
module.exports={MAX_BYTES,decodeSubtitle,timeMs,assText,toSrt};
