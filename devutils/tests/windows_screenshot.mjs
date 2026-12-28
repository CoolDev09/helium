// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.
// Use a temporary profile with DNS disabled. Serve only synthetic test pages.
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
const menu = process.env.HE_MENU;
const sidebar = process.env.HE_TEST_SIDEBAR === 'true';
if (menu) assert.ok(['ask','summary'].includes(menu));
const exe=resolve(process.env.HE_BIN);
const profile=fs.mkdtempSync(join(tmpdir(),'helium-fixture-'));
const args=['--user-data-dir='+profile,'--disable-extensions','--disable-background-networking','--no-first-run','--no-default-browser-check','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--remote-debugging-port=0','--window-size=1100,800','--allow-chrome-scheme-url','--force-device-scale-factor=1',...(menu ? ['--force-renderer-accessibility','--lang=en-US','--enable-logging=stderr'] : ['--headless']),'about:blank'];
const proc=spawn(exe,args,{windowsHide:true,stdio:['ignore','ignore','pipe']});
let died=false, diagnostic='';
proc.on('exit',(code)=>{died=true;console.log('Exit',code)});
proc.on('error',console.error);
proc.stderr.on('data',buf=>{
  if (menu) diagnostic = (diagnostic + buf).slice(-16384);
  if (!menu || /fatal|Unhandled IDC/i.test(buf)) console.log('stderr',String(buf).slice(0,500));
});
let ws,seq=0,callbacks=new Map(),issue='';
const timer=setTimeout(()=>{proc.kill();console.error('Timed out');process.exit(1)},115000);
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
 if(method==='Runtime.exceptionThrown')console.log('ERROR',p.exceptionDetails.exception?.description||p.exceptionDetails.text);
 if(method==='Runtime.consoleAPICalled')console.log('log',p.args.map(a=>String(a.value).slice(0,220)));
 if(method==='Fetch.requestPaused'){
   const u=new URL(p.request.url);
   let body='';
   if(p.resourceType==='Document'){
     console.log('fixture',u.href,p.frameId);
     if(issue==='login')body='<main role="dialog">Sign in to upload files</main>';
     else if(issue==='400')body='<title>Error 400 (Bad Request)</title><main>Malformed or illegal request</main>';
     else if(issue==='loading')body='<main>Waiting</main>';
     else if(u.hostname==='test.invalid')body='<!doctype html><main><h1>Test page for Helium</h1><p>Triangle</p><details><summary>More colors</summary>Indigo</details></main>';
     else if(sidebar && u.hostname==='chatgpt.com' && u.pathname==='/auth/login') {
       // A fixture-only value lets us verify profile sharing with the web
       // view. No credentials, actual provider requests or cookies.
       body='<!doctype html><main>Mock account</main><script>localStorage.setItem("test-account","fixture")</script>';
     }
     else if(['chatgpt.com','www.perplexity.ai'].includes(u.hostname)){
       const chat=u.hostname==='chatgpt.com';
       const editor=chat ?
         '<textarea id="mobile-composer-prompt" aria-label="Chat with ChatGPT"></textarea>' :
         '<div><div><div contenteditable="true" role="textbox" data-lexical-editor="true" aria-label="Ask anything…"></div></div></div>';
       const file=chat ? '<input hidden type="file" multiple accept="image/*" id="octane-mobile-composer-photos-input">' :
         '<input hidden multiple type="file" accept=".pdf,.doc,.png,.jpg">';
       const send='<button type="submit" aria-label="'+(chat?'Send message':'Submit')+'">Send</button>';
       body='<!doctype html><main><img src="blob:example" width=20 height=20><form>'+editor+
         (chat?file:'')+send+'</form>'+(chat?'':file)+'</main>'+
         '<script>const field=document.querySelector("textarea,[role=textbox]"),file=document.querySelector("input"),form=document.querySelector("form");'+
         'let promptText="",ready=false,sends=0,uploads=0;'+
         'field.oninput=()=>promptText=field.value??field.innerText;'+
         'file.onchange=()=>{uploads++;const x=document.createElement("button");x.type="button";x.setAttribute("aria-label","Remove screenshot.png");x.textContent="Remove";form.append(x);'+
         'x.setAttribute("aria-busy","true");setTimeout(()=>{x.removeAttribute("aria-busy");ready=true},1200)};'+
         'form.onsubmit=async e=>{e.preventDefault();sends++;if(!file.files.length){const reply=document.createElement("article");reply.setAttribute("data-message-author-role","assistant");reply.textContent="Sidebar reply "+promptText+" "+sends;form.after(reply);return}const pic=await createImageBitmap(file.files[0]); const el=document.createElement("div"); el.className="prose"; el.setAttribute("data-message-author-role","assistant");'+
         'el.textContent=ready&&uploads===1&&sends===1?"Reply "+promptText+" "+pic.width+"x"+pic.height:"Unexpected send";document.querySelector("main").append(el)};</script>';
     } else if(u.hostname==='www.google.com'){
       body=u.pathname==='/'?'<input type=file accept="image/*" name=encoded_image onchange="createImageBitmap(this.files[0]).then(p=>{if(p.width===200&&p.height===120)location.href=\'/search?vsrid=mock-image\'})">':'<form action="/search"><input type="hidden" name="vsrid" value="mock-image"><input name="q" placeholder="Add to your search"></form><main id="rso"><div class="VwiC3b">Matching image description for '+u.searchParams.get('q')+'</div></main>';
     }
   }
   if(body)await c('Fetch.fulfillRequest',{requestId:p.requestId,responseCode:200,body:Buffer.from(body).toString('base64'),responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}]},s);
   else await c('Fetch.failRequest',{requestId:p.requestId,errorReason:'Aborted'},s);
 }
}
async function checkMenu(s) {
 const selection = menu === 'ask';
 await c('Page.navigate',{url:'https://test.invalid/'},s);
 await waitFor(s,'document.querySelector("p")?.textContent==="Triangle"');
 const point = await read(s,`(()=>{
   const span = document.querySelector('p');
   span.textContent='rainbow';
   const range=document.createRange();
   range.selectNodeContents(span);
   getSelection().removeAllRanges();
   if (${selection}) getSelection().addRange(range);
   const r=range.getBoundingClientRect();
   return {x:r.x+r.width/2, y:r.y+r.height/2, text:getSelection().toString()};
 })()`);
 assert.equal(point.text,selection?'rainbow':'');
 for(const type of ['mousePressed','mouseReleased']){
   await c('Input.dispatchMouseEvent',{type,x:point.x,y:point.y,button:'right',
     buttons:type==='mousePressed'?2:0,clickCount:1},s);
 }
 const script=fileURLToPath(new URL('windows_menu.ps1',import.meta.url));
 const driver=spawn('powershell.exe',['-NoProfile','-NonInteractive','-File',script,
   '-BrowserId',String(proc.pid),'-Action',menu],{stdio:['ignore','pipe','inherit'],timeout:25000});
 let output='';
 driver.stdout.on('data',buf=>{output+=buf;process.stdout.write(buf);});
 const code=await new Promise((ok,no)=>{driver.on('error',no);driver.on('close',ok);});
 await delay(1000);
 assert.match(output,/Invoking Assistant >/);
 if (process.env.HE_BASELINE==='true') {
   assert.ok(died,'The baseline browser survived. No crash reproduced.');
   const id = selection ? 54103 : 54102;
   assert.ok(diagnostic.includes('Unhandled IDC: '+id) ||
     [0x80000003,0xc000001d,0xc0000409].includes(proc.exitCode>>>0),
     'Unexpected exit '+proc.exitCode);
   console.log('Reproduced Build 8 exit for',menu,'code',proc.exitCode);
   return;
 }
 assert.equal(code,0);
 assert.equal(died,false,'The browser exited during menu dispatch');
 const panel=await tab(t=>t.url.includes('/panel.html'));
 await waitFor(panel,selection ? `document.querySelector('#excerpt')?.value==='rainbow'` :
   `document.querySelector('#excerpt')?.value.includes('Test page for Helium') &&
    document.querySelector('#question')?.value.startsWith('Summarize')`);
 assert.equal(await read(s,'location.href'),'https://test.invalid/');
 // The native panel has its own WebContents and appears as a page target.
 const pageURLs=async()=> (await c('Target.getTargets')).targetInfos
     .filter(t=>t.type==='page').map(t=>t.url).sort();
 assert.deepEqual(await pageURLs(),['chrome://helium-assistant/panel.html','https://test.invalid/']);
 if (!selection) {
   await read(panel,`document.getElementById('guide').click()`);
   await waitFor(panel,`!document.getElementById('guideBar').hidden &&
     document.getElementById('excerpt').value.includes('More colors')`);
   await read(panel,`document.getElementById('endGuide').click()`);
   assert.equal(await read(s,'document.querySelector("details").open'),false);
   console.log('PASS native guided control preview and cancel');
 }
 await read(panel,`document.querySelector('#closePanel').click()`);
 await delay(600);
 assert.deepEqual(await pageURLs(),['https://test.invalid/']);
 assert.equal(await read(s,'document.querySelector("p").textContent'),'rainbow');
 console.log('PASS native menu, assistant preview, and source still responding',menu);
}

async function run() {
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
 await c('Fetch.enable',{patterns:[{urlPattern:'http*'}]});
 const s=await tab(t=>t.type==='page'&&t.url==='about:blank');
 // Let built-in content filtering finish its first-start reload before capturing.
 await delay(8500);
 if (menu) return checkMenu(s);
 if (process.env.HE_PROBE_BUILD8==='true') {
   await c('Page.navigate',{url:'chrome://newtab/'},s);
   await waitFor(s,`!!document.getElementById('query')`);
   await read(s,`document.getElementById('query').value='rainbow';document.getElementById('side').click()`);
   await delay(1600);
   console.log('Build 8 new tab probe',await read(s,`[location.href,document.getElementById('status')?.textContent]`));
   const overlay=(await c('Target.getTargets')).targetInfos.find(t=>t.url.includes('/panel.html'));
   console.log('Build 8 panel appeared',!!overlay);
   if(overlay){
     const panel=await tab(t=>t.targetId===overlay.targetId);
     await read(panel,`document.querySelector('#closePanel')?.click()`);
     await delay(500);
   }
 }
 if (process.env.HE_TEST_SETTINGS==='true') {
   await c('Page.navigate',{url:'chrome://settings/appearance'},s);
   const deep = `(function find(root){
     const page = root.querySelector('settings-appearance-behavior-page');
     if(page?.shadowRoot) return page.shadowRoot;
     for(const element of root.querySelectorAll('*')){
       if(element.shadowRoot){const hit = find(element.shadowRoot);if(hit)return hit;}
     }
   })(document)`;
   await waitFor(s,deep+`?.querySelector('#assistant-enter')?.getSelectedValue?.()==='perplexity'`,180);
   assert.equal(await read(s,deep+`.querySelectorAll('[pref-key^="helium.assistant."]').length`),sidebar ? 39 : 29);
   const changes = [['enter','duckduckgo'],['shiftEnter','chatgpt'],['ctrlEnter','google'],['selectionTarget','background'],['shotTimeout','180']];
   if (sidebar) changes.push(['sideWidth','360']);
   for(const [id,value] of changes){
     await read(s,`(()=>{const choice=${deep}.querySelector('#assistant-${id}').shadowRoot.querySelector('select');
       choice.value='${value}';choice.dispatchEvent(new Event('change',{bubbles:true}));})()`);
     await waitFor(s,deep+`.querySelector('#assistant-${id}').pref?.value==='${value}'`);
   }
   for (const provider of ['Google','ChatGPT','Perplexity']) {
     const toggle = deep+`.querySelector('#assistant-selection${provider}')`;
     await waitFor(s,toggle+`?.pref?.value===true`);
     await read(s,toggle+`.click()`);
     await waitFor(s,toggle+`?.pref?.value===false`);
   }
   await c('Page.navigate',{url:'chrome://newtab/'},s);
   await waitFor(s,`document.getElementById('query')?.placeholder.startsWith('Search DuckDuckGo')`);
   assert.ok(await read(s,`document.getElementById('google').innerText.includes('ChatGPT') &&
     document.getElementById('chatgpt').innerText.includes('Google')`));
   console.log('PASS native settings and independent Enter, Shift+Enter and Ctrl+Enter bindings');
   await read(s,`document.getElementById('query').value='rainbow';document.getElementById('side').click()`);
   const assistant = await tab(t=>t.url.includes('/panel.html'));
   await waitFor(assistant,`document.querySelector('#question')?.value==='rainbow'`);
   for (const [task,expected] of [['write','Help me write'],['study','Quiz me'],['research','Research'],['image','rainbow']]) {
     await read(s,`document.querySelector('[data-task="${task}"]').click()`);
     await waitFor(assistant,`document.querySelector('#question')?.value.startsWith('${expected}')`);
   }
   if (sidebar) {
     assert.equal(await read(assistant,`innerWidth`),360);
     await read(assistant,`document.getElementById('settings').click()`);
     await waitFor(assistant,`document.getElementById('reply').value==='sidebar' && document.getElementById('account').innerText==='Sign in with ChatGPT'`);
     await read(assistant,`document.getElementById('account').click()`);
     const login = await tab(t=>t.url==='https://chatgpt.com/auth/login');
     await waitFor(login,`localStorage.getItem('test-account')==='fixture'`);
     const auth = await c('Target.getTargetInfo',{},login);
     await c('Target.closeTarget',{targetId:auth.targetInfo.targetId});
     await delay(550);
     await read(assistant,`document.getElementById('question').value='rainbow';document.getElementById('ask').requestSubmit()`);
     const chat = await tab(t=>t.url==='https://chatgpt.com/');
     await waitFor(assistant,`!document.getElementById('chatBar').hidden && document.getElementById('stopDraft').hidden`,300);
     console.log('Sidebar state',await read(assistant,`document.getElementById('chatStatus').textContent`));
     await waitFor(chat,`document.querySelector('textarea')?.value==='rainbow' && !document.hidden`);
     assert.equal(await read(chat,`localStorage.getItem('test-account')`),'fixture');
     assert.ok(await read(chat,`typeof window.chrome?.send==='undefined'`));
     console.log('PASS shared first-party profile and isolated browser controls');
     assert.ok(await read(chat,`innerWidth>=300 && innerWidth<=360 && !document.querySelector('article')`));
     await read(chat,`document.querySelector('[type=submit]').click()`);
     await waitFor(chat,`document.querySelector('article')?.innerText==='Sidebar reply rainbow 1'`);
     await read(assistant,`document.getElementById('tools').click()`);
     await waitFor(assistant,`document.getElementById('chatBar').hidden`);
     await read(assistant,`document.getElementById('resume').click()`);
     await waitFor(chat,`!document.hidden && document.querySelector('article')?.innerText==='Sidebar reply rainbow 1'`);
     await read(assistant,`document.getElementById('tools').click()`);
     await waitFor(assistant,`document.getElementById('chatBar').hidden`);
     console.log('PASS sign-in launch, reviewed draft, visible response and same sidebar thread');
   }
   await read(assistant,`document.querySelector('#closePanel').click()`);
   await delay(600);
   console.log('PASS actual new-tab routing to all five panel commands');
 }
 await c('Page.navigate',{url:'https://test.invalid/'},s);
 await waitFor(s,'document.querySelector("h1")?.innerText==="Test page for Helium"');
 console.log('Ready');
 await delay(1600);
 for (const type of ['rawKeyDown','keyUp'])await c('Input.dispatchKeyEvent',{type,modifiers:9,key:'S',code:'KeyS',windowsVirtualKeyCode:83,nativeVirtualKeyCode:83},s);
 const popup=await tab(t=>t.url.includes('/snip.html'));
 await waitFor(popup,'document.querySelector("dialog[open]")');
 for(const [type,x,y] of [['mousePressed',80,80],['mouseMoved',280,200],['mouseReleased',280,200]])await c('Input.dispatchMouseEvent',{type,x,y,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1},popup);
 await waitFor(popup,'!document.getElementById("card").hidden');
 console.log('Card',await read(popup,'document.body.innerText'));
 await delay(800);
 for(const [provider,mode,expect] of [['perplexity','login','Sign in to Perplexity'],['google','400','400'],['chatgpt','loading','Cancelled']]){
   issue=mode;
   await read(popup,`document.querySelector('[data-provider="${provider}"]').click();document.getElementById("queryShot").value="rainbow";document.getElementById("sendShot").click()`);
   if(mode==='loading'){
     await waitFor(popup,'!document.getElementById("view").hidden');
     await read(popup,'document.getElementById("cancel").click()');
   }
   await waitFor(popup,`!document.getElementById("retry").hidden && document.getElementById("progress").innerText.includes("${expect}")`);
   assert.ok(await read(popup,`document.getElementById("queryShot").value==="rainbow" && document.getElementById("crop").naturalWidth===200`));
   console.log('PASS native recoverable screenshot',mode);
 }
 issue='';
 for(const provider of ['chatgpt','perplexity','google']){
  await read(popup,`document.querySelector('[data-provider="${provider}"]').click(); document.getElementById("queryShot").focus()`);
  await read(popup,'document.getElementById("queryShot").select()');
  await c('Input.insertText',{text:'test-'+provider},popup);
  for (const type of ['rawKeyDown','keyUp']) await c('Input.dispatchKeyEvent',
    {type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13},popup);
  let last='';
  for(let i=0;i<85;i++){
    await delay(200);
    const t=await read(popup,'[document.getElementById("progress").innerText,document.getElementById("answer").innerText,document.getElementById("queryShot").readOnly]');
    if(last!==String(t))console.log(provider,t);
    last=String(t);if(!t[2])break;
  }
  assert.ok(last.includes("test-"+provider)&&last.endsWith('false'), 'No matching reply: '+last);
  if (provider!=='google') assert.ok(last.includes("200x120"), 'Missing crop: '+last);
  console.log('PASS native handoff and inline answer',provider);
 }
 await read(popup,'document.getElementById("dismiss").click()');
 await delay(500);
 assert.equal((await c('Target.getTargets')).targetInfos.filter(t=>t.type==='page').length,1);
 console.log('PASS no abandoned tabs');
}
try { await run(); } finally {
 if(!died && ws?.readyState===1){await c('Browser.close').catch(()=>{}); ws.close();}
 await delay(700);
 if(!died)proc.kill();
 clearTimeout(timer);
}
