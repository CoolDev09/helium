// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.
// Run with Node 24 or newer. No network or credentials needed.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {
  destination, webAddress, handoff, promptText, pixels, requestBody, answerText, openBeside
} from '../../chromium/chrome/browser/resources/helium_assistant/core.js';

const root = new URL('../../', import.meta.url);
const dir = 'chromium/chrome/browser/resources/helium_assistant/';
const read = name => readFileSync(new URL(name, root), 'utf8');
const manifest = JSON.parse(read(dir + 'manifest.json'));
const component = read('patches/helium/core/ask-chatgpt.patch');

test('Enter uses Perplexity and Shift+Enter uses Google, with exact query encoding', () => {
  for (const text of ['C++ & café #1', 'what is 7 / 2?', '世界 🌎', 'a=b&next=https://example.org']) {
    for (const google of [false, true]) {
      const url = new URL(destination(' ' + text + ' ', google));
      assert.equal(url.origin, google ? 'https://www.google.com' : 'https://www.perplexity.ai');
      assert.equal(url.pathname, '/search');
      assert.deepEqual([...url.searchParams], [['q', text]]);
    }
  }
});

test('the new tab keeps web addresses intact and rejects sensitive or unsafe inputs', () => {
  for (const address of ['example.org/a?b=1#id', 'localhost:8443', 'http://127.0.0.1', 'https://[::1]/']) {
    const url = webAddress(address);
    assert.ok(url);
    assert.equal(destination(address), url);
    assert.equal(destination(address,true), url);
  }
  for (const address of [' ', 'chrome://settings', 'file:///secret', 'data:text/html,abc', 'javascript:alert(1)',
                         'https://me:password@example.org', 'me:password@example.org', 'ftp://private/file']) {
    assert.equal(destination(address), null);
    assert.equal(webAddress(address), null);
  }
});

test('only short unattached questions enter a ChatGPT URL', () => {
  const question = 'Why? & how #2';
  const plan = handoff(question);
  assert.equal(plan.copy, null);
  assert.equal(new URL(plan.url).searchParams.get('q'),question);
  assert.equal(new URL(plan.url).origin, 'https://chatgpt.com');
  const textPlan = {url:'https://chatgpt.com/',copy:'text'};
  assert.deepEqual(handoff(question,'private text'),textPlan);
  assert.deepEqual(handoff('é'.repeat(2000)),textPlan);
  assert.deepEqual(handoff(question,'','data:image/png;base64,AAAA'),{...textPlan,copy:'image'});
  assert.ok(promptText(question,'quoted\n"data"').includes(JSON.stringify({excerpt:'quoted\n"data"'})));
});

test('screen coordinates are scaled, rounded outwards and clamped', () => {
  const box = {x:10,y:12,w:40,h:36,vw:100,vh:80};
  assert.deepEqual(pixels(box,200,160),[20,24,80,72]);
  assert.deepEqual(pixels({...box,x:10.5,y:10.5},125,100),[13,13,51,46]);
  assert.deepEqual(pixels({...box,x:-5,y:70},100,80),[0,70,35,10]);
  for (const invalid of [{x:101},{x:NaN},{h:0},{w:3},{vw:0},{vh:Infinity}]) {
    assert.equal(pixels({...box,...invalid},100,80),null);
  }
});

test('inline requests cap history and preserve images, text, answers and refusals', () => {
  const history = Array.from({length:10},(_,i)=>({role:i%2?'assistant':'user',content:String(i)}));
  const data = 'data:image/png;base64,AA==';
  const body = requestBody(history,'Identify this','',data);
  assert.equal(body.store, false);
  assert.deepEqual(body.input.slice(0,-1),history.slice(-8));
  assert.deepEqual(body.input.at(-1).content,[{type:'input_text',text:'Identify this'},{type:'input_image',image_url:data}]);
  assert.equal(requestBody([], 'summarize', 'abc').input[0].content.length,1);
  assert.equal(answerText({output:[{type:'reasoning'},{type:'message',content:[
    {type:'output_text',text:'Answer'},{type:'refusal',refusal:'Unavailable'}]}]}),'Answer\nUnavailable');
  assert.equal(answerText({}), '');
});

test('web replies prefer a split and retry once on unsupported tabs', async () => {
  const calls = [];
  const tab = {id:12,windowId:3};
  const tabs = {createSplit(){}, async create(args){ calls.push(args); return args; }};
  const url = 'https://chatgpt.com/';
  assert.equal((await openBeside(tabs,tab,url)).splitWithTabId,12);
  for (const settings of [{pinned:true},{splitViewId:0}]) {
    assert.deepEqual(await openBeside(tabs,{...tab,...settings},url),{active:true,windowId:3,url});
  }
  const fallback = {...tabs, async create(args) {
    if ('splitWithTabId' in args) throw new Error('Unsupported');
    return tabs.create(args);
  }};
  assert.equal((await openBeside(fallback,tab,url)).splitWithTabId,undefined);
  assert.equal((await openBeside({create:tabs.create},tab,url)).splitWithTabId,undefined);
  assert.equal(calls.length,5);
});

test('component identity, resources and permissions agree with the browser', () => {
  const hash = createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex');
  const id = [...hash.slice(0,32)].map(c => String.fromCharCode(97+parseInt(c,16))).join('');
  const header = read('chromium/components/helium_services/extension_ids.h');
  assert.ok(header.includes(id));
  assert.ok(header.includes(createHash('sha1').update(id).digest('hex').toUpperCase()));
  for (const file of readdirSync(new URL(dir,root))) {
    assert.ok(component.includes('file="helium_assistant/' + file + '"'),file);
  }
  assert.equal(manifest.incognito,'not_allowed');
  assert.deepEqual(manifest.permissions.sort(),['activeTab','contextMenus','scripting','sidePanel','storage']);
  assert.equal(manifest.host_permissions,undefined);
  assert.equal(manifest.content_scripts,undefined);
  assert.deepEqual(manifest.optional_host_permissions,['https://api.openai.com/*']);
  assert.equal(read('patches/series').split('\n').filter(x=>x==='helium/core/ask-chatgpt.patch').length,1);
});

test('page controls, icons and local scripts all resolve', () => {
  const icons = read(dir+'ui.js');
  for (const page of ['home','panel']) {
    const html = read(dir+page+'.html');
    const js = read(dir+page+'.js');
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
    assert.equal(new Set(ids).size,ids.length);
    for (const [,id] of js.matchAll(/\$\('([^']+)'\)/g)) assert.ok(ids.includes(id),id);
    for (const [,icon] of html.matchAll(/data-icon="([^"]+)"/g)) assert.ok(icons.includes(icon+':'),icon);
    assert.ok(html.includes('type="module" src="'+page+'.js"'));
    assert.ok(!html.includes('https://'));
  }
});

test('worker ignores private tabs and foreign messages, delivering jobs once per window', async t => {
  const event = () => ({addListener(fn) { this.trigger=fn; }});
  const opened = [];
  const getURL = path => 'chrome-extension://test/'+path;
  const runtime = {onMessage:event(),onStartup:event(),onInstalled:event(),getURL,async sendMessage(){}};
  globalThis.chrome = {runtime, contextMenus:{onClicked:event()}, commands:{onCommand:event()},
    action:{onClicked:event()}, sidePanel:{async open({windowId}){opened.push(windowId);}}};
  t.after(()=>delete globalThis.chrome);
  const timers = [];
  t.mock.method(globalThis,'setTimeout',fn=>{timers.push(fn);});
  await import(new URL(dir+'worker.js',root));
  const tab = {id:8,windowId:4};
  const take = (windowId,url=getURL('panel.html')) => {
    let result;
    runtime.onMessage.trigger({type:'take',windowId},{url},value=>{result=value;});
    return result;
  };
  await chrome.action.onClicked.trigger({...tab,incognito:true});
  assert.deepEqual(opened,[]);
  chrome.commands.onCommand.trigger('select-area',tab);
  assert.equal(take(4,'https://example.org/'),undefined);
  assert.equal(take(5),null);
  assert.equal(take(4).task,'capture');
  assert.equal(take(4),null);
  chrome.contextMenus.onClicked.trigger({menuItemId:'study',selectionText:'x'.repeat(17000)},tab);
  const job = take(4);
  assert.equal(job.selection.length,16000);
  assert.equal(job.clipped,true);
  assert.equal(job.fromHome,false);
  runtime.onMessage.trigger({type:'home',task:'study',text:'chemistry'},{url:getURL('home.html'),tab},()=>{});
  assert.equal(take(4).fromHome,true);
  await chrome.action.onClicked.trigger(tab);
  timers.at(-1)();
  assert.equal(take(4),null);
  assert.deepEqual(opened,[4,4,4,4]);
});
