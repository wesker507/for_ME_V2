'use strict';
const {MAX_BYTES,toSrt}=require('./subtitles');
const crypto=require('node:crypto');
const cache=new Map(), inflight=new Map();
const TTL=30*60*1000, CACHE_LIMIT=12*1024*1024, MAX_INFLIGHT=12;
let cachedBytes=0;
function keyFor(ref,path){return crypto.createHash('sha256').update(ref+'\0'+path).digest('hex').slice(0,32);}
function originFor(req){
  if(process.env.ADDON_BASE_URL){const u=new URL(process.env.ADDON_BASE_URL);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('Invalid ADDON_BASE_URL');return u.origin;}
  const host=req.headers?.host;
  if(typeof host!=='string'||! /^(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?|\[::1\])(?::\d{1,5})?$/i.test(host))throw Error('Invalid host');
  return `${process.env.VERCEL||req.socket?.encrypted?'https':'http'}://${host}`;
}
async function fetchBytes(url,fetcher){
  const response=await fetcher(url,{signal:AbortSignal.timeout(6500),redirect:'error'});
  if(!response.ok)throw Error(`Source HTTP ${response.status}`);
  const length=Number(response.headers.get('content-length'));
  if(length>MAX_BYTES)throw Error('Source too large');
  if(!response.body)throw Error('Empty source');
  const reader=response.body.getReader(); const chunks=[];let size=0;
  try {while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BYTES){await reader.cancel();throw Error('Source too large');}chunks.push(Buffer.from(value));}} finally {reader.releaseLock();}
  return Buffer.concat(chunks,size);
}
async function getConverted(key,url,ext,fetcher=fetch){
  const found=cache.get(key);
  if(found){cache.delete(key);cachedBytes-=found.body.length;if(found.until>Date.now()){cache.set(key,found);cachedBytes+=found.body.length;return found.body;}}
  if(inflight.has(key))return inflight.get(key);
  if(inflight.size>=MAX_INFLIGHT)throw Error('Server busy');
  const job=(async()=>{
    const raw=await fetchBytes(url,fetcher);
    const body=Buffer.from(toSrt(raw,ext),'utf8');
    if(body.length>MAX_BYTES)throw Error('Output too large');
    while(cache.size>=64||cachedBytes+body.length>CACHE_LIMIT){const oldest=cache.keys().next().value;if(oldest===undefined)break;cachedBytes-=cache.get(oldest).body.length;cache.delete(oldest);}
    cache.set(key,{body,until:Date.now()+TTL});cachedBytes+=body.length;return body;
  })();
  inflight.set(key,job);try{return await job;}finally{inflight.delete(key);}
}
module.exports={keyFor,originFor,getConverted};
