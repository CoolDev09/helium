// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.
// Run in Xvfb on an isolated runner with Playwright's bundled Chromium.
// Every page is a local fixture. No real provider requests or accounts.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cpSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {chromium} from 'playwright';

const extension = resolve('test-extension');
cpSync(process.env.SOURCE_DIR,extension,{recursive:true});
const manifestPath = resolve(extension,'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath));
delete manifest.key;
// Only the disposable test installation pre-approves these sites.
manifest.host_permissions = manifest.optional_host_permissions.filter(host=>!host.includes('api.openai'));
delete manifest.optional_host_permissions;
writeFileSync(manifestPath,JSON.stringify(manifest));
// Give failures in isolated-world scripts a visible location in the test log.
const bridge=resolve(extension,'providers.js');
writeFileSync(bridge,readFileSync(bridge,'utf8')
  // A tab created from an extension can navigate before Playwright has
  // attached the local response handler. Register the target first.
  .replace('url:service.url,active:false',"url:'about:blank',active:false")
  .replace('job.tabId = target.id;', 'job.tabId = target.id; await pause(850); await browser.tabs.update(target.id,{url:service.url});')
  .replace('const allowed = {','try { const allowed = {')
  .replace('const pause = ms', 'catch (e) { return {error:phase+" "+String(e.stack).slice(0,300)}; } }\nconst pause = ms')
  .replace('} catch {\n      // Lens','} catch (err) { throw new Error(phase+" "+err.message);\n      // Lens'));
const context = await chromium.launchPersistentContext('',{
  channel:'chromium',headless:false,viewport:null,
  args:['--disable-extensions-except='+extension,'--load-extension='+extension,
    '--disable-background-networking','--window-size=1140,830','--host-resolver-rules=MAP * ~NOTFOUND']
});
context.setDefaultTimeout(16000);
const page = context.pages()[0];
context.on('page',async target=>{
  if (target===page) return;
  // The harness otherwise emulates focus for every background document.
  try {
    const session=await context.newCDPSession(target);
    await session.send('Emulation.setFocusEmulationEnabled',{enabled:false});
  } catch {}
});
const shots = [];
const chats = [];
function mockChat(chat) {
  return '<!doctype html><main><form><textarea id="'+(chat?'prompt-textarea':'ask-input')+'"></textarea>'+
    '<input type="file" accept="image/*"><button type="submit" aria-label="Submit" data-testid="send-button">Send</button></form></main>'+
    '<script>const field=document.querySelector("textarea"), file=document.querySelector("input");'+
    'file.onchange=()=>{const x=document.createElement("button");x.type="button";x.setAttribute("aria-label","Remove file");x.textContent=file.files[0].name;file.parentNode.append(x)};'+
    'document.querySelector("form").onsubmit=async e=>{e.preventDefault();'+
    'const pic=await createImageBitmap(file.files[0]);const el=document.createElement("div");'+
    'el.className="prose";el.setAttribute("data-message-author-role","assistant");'+
    'el.textContent="Reply "+field.value+" "+pic.width+"x"+pic.height;document.querySelector("main").append(el);'+
    'console.log("SENT "+field.value)};</script>';
}
await context.route('**/*',async route=>{
  const url = new URL(route.request().url());
  if (url.protocol === 'chrome-extension:') return route.continue();
  if (route.request().resourceType() !== 'document') return route.abort();
  let body;
  if (url.hostname === 'test.invalid') body='<!doctype html><main><h1>Page to capture</h1><p>Sample</p></main>';
  else if (['chatgpt.com','www.perplexity.ai'].includes(url.hostname)) body=mockChat(url.hostname==='chatgpt.com');
  else if (url.hostname === 'www.google.com') {
    if (url.pathname === '/') body='<input type=file accept="image/*" name=encoded_image onchange="location.href=\'/search?photo=1\'">';
    else body='<form action="/search"><input name="q" placeholder="Add to your search"></form>'+
      '<main id="rso"><div class="VwiC3b">Matching image description for '+url.searchParams.get('q')+'</div></main>';
  }
  if (!body) return route.abort();
  if (url.hostname!=='test.invalid') shots.push(url.hostname);
  return route.fulfill({contentType:'text/html',body});
});
context.on('console',message=>{
  if(message.text().startsWith('SENT ')) chats.push(message.text());
  if(message.type()==='error')console.log(message.text().slice(0,200));
});
context.on('weberror',e=>console.log(e.error().message));
context.on('requestfailed',r=>console.log('Fixture request failed',r.url().split('?')[0].slice(0,120),r.failure()?.errorText));
const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
const tabs = () => worker.evaluate(async()=> (await chrome.tabs.query({})).map(t=>[t.id,t.active,t.status,t.url]));
const hotkey = () => execFileSync('python3',['-c',[
  'import ctypes as c, time',
  'x=c.CDLL("libX11.so.6"); xt=c.CDLL("libXtst.so.6")',
  'x.XOpenDisplay.restype=c.c_void_p; d=c.c_void_p(x.XOpenDisplay(None))',
  'keys=[x.XKeysymToKeycode(d,k) for k in (0xffe9,0xffe1,ord("s"))]',
  'for pressed in (1,0):',
  ' for k in (keys if pressed else keys[::-1]): xt.XTestFakeKeyEvent(d,k,pressed,0); x.XFlush(d); time.sleep(.04)'
].join('\n')]);
let frame;
try {
  await page.goto('https://test.invalid/');
  await page.bringToFront();
  await page.locator('h1').click();
  const commands = await worker.evaluate(async()=>await chrome.commands.getAll());
  assert.ok(commands.some(c=>c.name==='select-area' && c.shortcut));
  hotkey();
  await page.locator('dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({state:'detached'});
  assert.deepEqual(shots,[]);
  console.log('PASS real keyboard command and cancel');
  hotkey();
  await page.locator('dialog[open]').waitFor();
  await page.mouse.move(80,80);
  await page.mouse.down();
  await page.mouse.move(280,200,{steps:8});
  await page.mouse.up();
  const url=/^chrome-extension:.*\/snip\.html/;
  for(let i=0;i<50 && !frame;i++){
    frame=page.frames().find(f=>url.test(f.url()));
    if(!frame)await page.waitForTimeout(180);
  }
  assert.ok(frame,'screenshot frame');
  const question=frame.locator('#queryShot');
  await question.waitFor();
  await frame.waitForFunction(()=>document.querySelector('#crop').naturalWidth>0);
  assert.deepEqual(shots,[]);
  assert.deepEqual(await frame.locator('#crop').evaluate(img=>[img.naturalWidth,img.naturalHeight]),[200,120]);
  console.log('PASS actual screenshot crop and no traffic before Ask');
  for(const id of ['chatgpt','perplexity','google']){
    await frame.locator('[data-provider='+id+']').click();
    await question.fill('test-'+id);
    await frame.locator('#sendShot').click();
    const answer=frame.locator('#answer');
    await frame.waitForFunction(()=>!document.querySelector('#answer').hidden || !document.querySelector('#view').hidden);
    if(!await answer.isVisible())throw new Error(await frame.locator('#progress').innerText());
    await frame.locator('#view').waitFor();
    assert.equal(await answer.innerText(),id==='google'?'Matching image description for test-google':'Reply test-'+id+' 200x120');
    assert.equal((await tabs()).find(t=>t[1])[3],'https://test.invalid/');
    console.log('PASS '+id+' background image, query and inline result');
  }
  assert.deepEqual(chats,['SENT test-chatgpt','SENT test-perplexity']);
  await frame.locator('#dismiss').click();
  await page.waitForTimeout(600);
  assert.equal((await tabs()).length,1);
  console.log('PASS no duplicate sends, no abandoned tabs');
} catch (error) {
  console.log('Fixture tabs',await tabs().catch(()=>[]));
  for(const target of context.pages().filter(p=>p!==page))console.log('Fixture state',await target.evaluate(()=>[
    document.visibilityState,document.body.innerText.slice(0,120),document.querySelector('textarea')?.value,
    document.querySelector('input[type=file]')?.files.length
  ]).catch(()=>[]));
  console.log('Fixture frame',await frame?.locator('body').innerText({timeout:1000}).catch(()=>'unavailable'));
  console.log('Fixture diagnostics',await frame?.evaluate(()=>({
    size:document.querySelector('#crop')?.src?.length, disabled:document.querySelector('textarea')?.disabled,
    icons:document.querySelectorAll('svg').length, extension:!!globalThis.chrome?.runtime?.id
  })).catch(()=>{}));
  throw error;
} finally {await context.close();}
