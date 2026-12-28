// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.
// Use a temporary profile with DNS disabled. Serve only synthetic test pages.
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {resolve,join} from 'node:path';
import fs from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
const exe=resolve(process.env.HE_BIN);
const profile=fs.mkdtempSync(join(tmpdir(),'helium-fixture-'));
const args=['--user-data-dir='+profile,'--disable-extensions','--disable-background-networking','--no-first-run','--no-default-browser-check','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--remote-debugging-port=0','--window-size=1100,800','--headless','about:blank'];
const proc=spawn(exe,args,{windowsHide:true,stdio:['ignore','ignore','pipe']});
let died=false;
proc.on('exit',(code)=>{died=true;console.log('Exit',code)});
proc.on('error',console.error);
proc.stderr.on('data',buf=>console.log('stderr',String(buf).slice(0,350)));
let ws,seq=0,callbacks=new Map();
const timer=setTimeout(()=>{proc.kill();console.error('Timed out');process.exit(1)},90000);
function c(method,params={},sessionId) {
  const id=++seq;
  return new Promise((ok,no)=>{callbacks.set(id,{ok,no});ws.send(JSON.stringify({id,method,params,sessionId}));});
}
async function read(sessionId,expression,awaitPromise=true){
 const x=await c('Runtime.evaluate',{expression,returnByValue:true,awaitPromise,userGesture:true},sessionId);
 if(x.exceptionDetails)throw Error(x.exceptionDetails.exception?.description||x.exceptionDetails.text);
 return x.result.value;
}
async function tab(match) {
 for(let i=0;i<50;i++){
  const t=(await c('Target.getTargets')).targetInfos.find(match);
  if(t) {
    const {sessionId:s}=await c('Target.attachToTarget',{targetId:t.targetId,flatten:true});
    await c('Runtime.enable',{},s);await c('Page.enable',{},s);await c('Inspector.enable',{},s);return s;
  }
  await delay(100);
 }
 console.log((await c('Target.getTargets')).targetInfos.map(t=>[t.url,t.type]));
 throw Error('Tab not found');
}
async function waitFor(s,expr,count=80){
 for(let i=0;i<count;i++){if(await read(s,expr).catch(()=>false))return; await delay(100);}
 throw Error('Timeout '+expr);
}
async function handle(e){
 const {method,params:p,sessionId:s}=e;
 if(['Target.targetCreated','Target.targetDestroyed','Target.targetCrashed','Target.targetInfoChanged','Target.detachedFromTarget','Inspector.detached','Inspector.targetCrashed','Page.frameNavigated','Page.frameDetached','Page.javascriptDialogOpening'].includes(method))console.log('event',method,JSON.stringify(p).slice(0,320));
 if(method==='Runtime.exceptionThrown')console.log('ERROR',p.exceptionDetails.exception?.description||p.exceptionDetails.text);
 if(method==='Runtime.consoleAPICalled')console.log('log',p.args.map(a=>String(a.value).slice(0,220)));
 if(method==='Fetch.requestPaused'){
   const u=new URL(p.request.url);
   let body='';
   if(p.resourceType==='Document'){
     console.log('fixture',u.href,p.frameId);
     if(u.hostname==='test.invalid')body='<!doctype html><main><h1>Test page for Helium</h1><p>Triangle</p></main>';
     else if(['chatgpt.com','www.perplexity.ai'].includes(u.hostname)){
       body='<!doctype html><main><form><textarea id="'+(u.hostname==='chatgpt.com'?'prompt-textarea':'ask-input')+'"></textarea><input type="file" accept="image/*"><button data-testid="send-button" type="submit">Send</button></form></main><script>const file=document.querySelector("input"),field=document.querySelector("textarea"); file.onchange=()=>{const x=document.createElement("button"); x.setAttribute("aria-label","Remove file");x.textContent=file.files[0].name;file.parentNode.append(x)};document.querySelector("form").onsubmit=async e=>{e.preventDefault();const pic=await createImageBitmap(file.files[0]); const el=document.createElement("div"); el.className="prose"; el.setAttribute("data-message-author-role","assistant");el.textContent="Reply "+field.value+" "+pic.width+"x"+pic.height;document.querySelector("main").append(el)};</script>';
     } else if(u.hostname==='www.google.com'){
       body=u.pathname==='/'?'<input type=file accept="image/*" name=encoded_image onchange="location.href=\'/search?photo=1\'">':'<form action="/search"><input name="q" placeholder="Add to your search"></form><main id="rso"><div class="VwiC3b">Matching image description for '+u.searchParams.get('q')+'</div></main>';
     }
   }
   if(body)await c('Fetch.fulfillRequest',{requestId:p.requestId,responseCode:200,body:Buffer.from(body).toString('base64'),responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}]},s);
   else await c('Fetch.failRequest',{requestId:p.requestId,errorReason:'Aborted'},s);
 }
}
try {
 const port=join(profile,'DevToolsActivePort');
 for(let i=0;i<150&&!died&&!fs.existsSync(port);i++)await delay(100);
 const [number,url]=fs.readFileSync(port,'utf8').split(/\r?\n/);
 ws=new WebSocket('ws://127.0.0.1:'+number+url);
 await new Promise((ok,no)=>{ws.onopen=ok;ws.onerror=no});
 ws.onmessage=({data})=>{
   const e=JSON.parse(data);
   if(e.id){const item=callbacks.get(e.id);callbacks.delete(e.id);if(e.error)item.no(Error(e.error.message));else item.ok(e.result);}
   else handle(e).catch(err=>console.log('Event',err.message));
 };
 console.log((await c('Browser.getVersion')).product);
 await c('Target.setDiscoverTargets',{discover:true});await c('Fetch.enable',{patterns:[{urlPattern:'http*'}]});
 const s=await tab(t=>t.type==='page'&&t.url==='about:blank');
 // Let built-in content filtering finish its first-start reload before capturing.
 await delay(8500);
 await c('Page.navigate',{url:'https://test.invalid/'},s);
 await waitFor(s,'document.querySelector("h1")?.innerText==="Test page for Helium"');
 console.log('Ready');
 await delay(1600);
 for (const type of ['rawKeyDown','keyUp'])await c('Input.dispatchKeyEvent',{type,modifiers:9,key:'S',code:'KeyS',windowsVirtualKeyCode:83,nativeVirtualKeyCode:83},s);
 let popup;
 try {popup=await tab(t=>t.url.includes('/snip.html'));} catch {
   console.log('Trying the native panel command');
   await c('Page.navigate',{url:'chrome://helium-assistant/'},s);
   await waitFor(s,'document.getElementById("landscape")?.childElementCount>0');
   await read(s,'document.getElementById("side").click()');
   const panel=await tab(t=>t.url.includes('/panel.html'));
   await c('Page.navigate',{url:'https://test.invalid/'},s);
   await waitFor(s,'document.querySelector("h1")?.innerText==="Test page for Helium"');
   await delay(1000);
   await read(panel,'document.getElementById("capture").click()');
   popup=await tab(t=>t.url.includes('/snip.html'));
 }
 console.log('snip',await read(popup,'document.body.innerText'));
 await waitFor(popup,'document.querySelector("dialog[open]")');
 for(const [type,x,y] of [['mousePressed',80,80],['mouseMoved',280,200],['mouseReleased',280,200]])await c('Input.dispatchMouseEvent',{type,x,y,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1},popup);
 await waitFor(popup,'!document.getElementById("card").hidden');
 console.log('Card',await read(popup,'document.body.innerText'));
 await read(popup,`(()=>{const orig=chrome.send;chrome.send=function(n,a){console.log('call',a[0],a[1],a[2]?.url,a[2]?.id);return orig.call(chrome,n,a)};const cb=cr.webUIResponse;cr.webUIResponse=function(i,s,v){console.log('response',i,s,typeof v==='object'?Object.keys(v||{}).join(','):String(v).slice(0,100));return cb.call(cr,i,s,v)};addEventListener('pagehide',()=>console.log('card unloaded'));})()`);
 await delay(800);
 for(const provider of ['chatgpt','perplexity','google']){
  await read(popup,`document.querySelector('[data-provider="${provider}"]').click(); document.getElementById("queryShot").value='test-${provider}'; document.getElementById('sendShot').click()`);
  let last='';
  for(let i=0;i<85;i++){
    await delay(200);
    const t=await read(popup,'[document.getElementById("progress").innerText,document.getElementById("answer").innerText,document.getElementById("queryShot").readOnly]');
    if(last!==String(t))console.log(provider,t);
    last=String(t);if(!t[2])break;
  }
  assert.ok(last.includes("test-"+provider), 'No matching reply: '+last);
  if (provider!=='google') assert.ok(last.includes("200x120"), 'Missing crop: '+last);
  console.log('PASS native handoff and inline answer',provider);
 }
} catch (error) {
 await delay(2000);
 console.log('Post-failure tabs',JSON.stringify(await c('Target.getTargets')).slice(0,1600));
 throw error;
} finally {
 if(ws?.readyState===1){await c('Browser.close').catch(()=>{}); ws.close();}
 await delay(700);
 if(!died)proc.kill();
 clearTimeout(timer);
}
