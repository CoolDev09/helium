// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.
// Run with Node 24 or newer. No network or credentials needed.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {
  destination, webAddress, handoff, promptText, pixels, requestBody, answerText, openBeside,
  searchEngine, chatAccess, signIn, apps, withApps
} from '../../chromium/chrome/browser/resources/helium_assistant/core.js';
import {
  chatPath, transfer, fillComposer, readContext, replaceSelection, selectedReply
} from '../../chromium/chrome/browser/resources/helium_assistant/bridge.js';
import {
  describeControls, guidePrompt, parsePlan, runControl
} from '../../chromium/chrome/browser/resources/helium_assistant/guide.js';
import {accessFor,providers,providerStep,runShot} from '../../chromium/chrome/browser/resources/helium_assistant/providers.js';
import {claimShot} from '../../chromium/chrome/browser/resources/helium_assistant/capture.js';

const root = new URL('../../', import.meta.url);
const dir = 'chromium/chrome/browser/resources/helium_assistant/';
const read = name => readFileSync(new URL(name, root), 'utf8');
const manifest = JSON.parse(read(dir + 'manifest.json'));
const component = read('patches/helium/core/ask-chatgpt.patch');

test('the two search surfaces use the same three shortcuts and exact encoding', () => {
  const patch = read('patches/helium/core/search/enter-search-shortcuts.patch');
  assert.ok(patch.includes('control && !shift && !alt && !command'));
  assert.ok(patch.includes('shortcut != SearchShortcut::kChatGPT &&'));
  assert.ok(patch.includes('!control || chat_search'));
  assert.ok(patch.includes('https://chatgpt.com/?hints=search&q='));
  for (let i = 0; i < 16; i++) {
    const event = {ctrlKey:i&1, shiftKey:i&2, altKey:i&4, metaKey:i&8};
    assert.equal(searchEngine(event), ['perplexity','chatgpt','google'][i] ?? null);
  }
  assert.equal(searchEngine({ctrlKey:true, isComposing:true}), null);
  for (const text of ['C++ & café #1', 'what is 7 / 2?', '世界 🌎', 'a=b&next=https://example.org']) {
    for (const engine of ['google','perplexity','chatgpt']) {
      const url = new URL(destination(' ' + text + ' ', engine));
      if (engine === 'chatgpt') {
        assert.equal(url.origin, 'https://chatgpt.com');
        assert.deepEqual([...url.searchParams], [['hints','search'],['q',text]]);
        continue;
      }
      assert.equal(url.origin, engine === 'google' ? 'https://www.google.com' : 'https://www.perplexity.ai');
      assert.equal(url.pathname, '/search');
      assert.deepEqual([...url.searchParams], [['q', text]]);
    }
  }
});

test('connected apps are requested by name without Gmail, Drive or Calendar permissions', () => {
  const question = 'Which files did I share?';
  assert.equal(withApps(question,[]),question);
  assert.equal(withApps(question,['invalid']),question);
  const multi = withApps(question,['gmail','google-drive']);
  assert.ok(multi.includes('Gmail and Google Drive'));
  assert.ok(multi.endsWith(question));
  assert.ok(!multi.includes('Calendar'));
  assert.deepEqual(apps.map(app=>app.slug),['gmail','google-drive','google-calendar']);
  assert.equal(handoff(multi,2).copy,'text');
  assert.ok(!manifest.optional_host_permissions.some(p=>/mail\.|drive\.|calendar\.|googleapis/.test(p)));
});

test('the new tab keeps web addresses intact and rejects sensitive or unsafe inputs', () => {
  for (const address of ['example.org/a?b=1#id', 'localhost:8443', 'http://127.0.0.1', 'https://[::1]/']) {
    const url = webAddress(address);
    assert.ok(url);
    assert.equal(destination(address), url);
    assert.equal(destination(address,'google'), url);
    assert.equal(destination(address,'chatgpt'), url);
  }
  for (const address of [' ', 'chrome://settings', 'file:///secret', 'data:text/html,abc', 'javascript:alert(1)',
                         'https://me:password@example.org', 'me:password@example.org', 'ftp://private/file']) {
    assert.equal(destination(address), null);
    assert.equal(destination(address,'chatgpt'), null);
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
  assert.deepEqual(manifest.optional_host_permissions,[
    ...accessFor('google').origins,...accessFor('perplexity').origins,...chatAccess.origins,'https://api.openai.com/*']);
  assert.deepEqual(manifest.web_accessible_resources[0].resources,['snip.html']);
  assert.deepEqual(chatAccess.origins,['https://chatgpt.com/*']);
  assert.equal(signIn,'https://chatgpt.com/auth/login');
  assert.equal(read('patches/series').split('\n').filter(x=>x==='helium/core/ask-chatgpt.patch').length,1);
});

test('page controls, icons and local scripts all resolve', () => {
  const icons = read(dir+'ui.js');
  for (const page of ['home','panel','snip']) {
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
  const runtime = {onMessage:event(),onConnect:event(),onStartup:event(),onInstalled:event(),getURL,async sendMessage(){}};
  const captures = [];
  globalThis.chrome = {runtime, contextMenus:{onClicked:event()}, commands:{onCommand:event()},
    scripting:{async executeScript(args){ captures.push(args); return [{result:null}]; }},
    action:{onClicked:event()}, sidePanel:{async open({windowId}){opened.push(windowId);}}};
  t.after(()=>delete globalThis.chrome);
  const timers = [];
  t.mock.method(globalThis,'setTimeout',fn=>{timers.push(fn);});
  await import(new URL(dir+'worker.js',root));
  const tab = {id:8,windowId:4,url:'https://example.org/'};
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
  assert.equal(captures[0].func.name,'selectArea');
  assert.equal(captures[0].target.tabId,tab.id);
  assert.equal(take(4),null);
  chrome.contextMenus.onClicked.trigger({menuItemId:'capture'},tab);
  assert.equal(captures.length,2);
  assert.equal(claimShot({url:getURL('snip.html')+'?id=bad',tab,frameId:2}),null);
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
  chrome.commands.onCommand.trigger('rewrite',tab);
  assert.equal(take(4).task,'rewrite');
  assert.deepEqual(opened,[4,4,4,4]);
});

test('only an active first-party ChatGPT composer in this window can receive drafts', async () => {
  const tab = {id:5, url:'https://chatgpt.com/c/abc-123', active:true, windowId:7, status:'complete'};
  const calls = [];
  let current;
  const browser = {
    tabs:{get:async () => current},
    scripting:{async executeScript(args) { calls.push(args); return [{result:'draft'}]; }}
  };
  for (const url of ['https://chatgpt.com/auth/login','https://chatgpt.com.example.com/',
    'https://chatgpt.com/x','http://chatgpt.com/','https://chatgpt.com/?q=user','https://chatgpt.com/share/123']) {
    current = {...tab,url};
    assert.equal(chatPath(current,7),null);
    assert.equal(await transfer(browser,5,7,'secret','',()=>true),'unavailable');
  }
  for (const overrides of [{active:false},{windowId:8},{incognito:true}]) {
    current = {...tab,...overrides};
    assert.notEqual(await transfer(browser,5,7,'secret','',()=>true),'draft');
  }
  current = tab;
  await transfer(browser,5,7,'secret','',()=>false);
  assert.equal(calls.length,0);
  assert.equal(await transfer(browser,5,7,'prompt','',()=>true),'draft');
  assert.deepEqual(calls,[{target:{tabId:5},func:fillComposer,args:['/c/abc-123','prompt','']}]);
});

test('web handoff fills an empty composer once and never sends or replaces a draft', async t => {
  const field = {tagName:'TEXTAREA', value:'existing', isConnected:true, checkVisibility:()=>true,
    closest:()=>null, getAttribute:()=>null, focus(){ document.activeElement = field; }};
  const actions = [];
  globalThis.location = new URL('https://chatgpt.com/');
  globalThis.document = {visibilityState:'visible', querySelector(selector){
    assert.equal(selector,'#prompt-textarea'); return field;
  },execCommand(name, _, text){ actions.push(name); field.value=text; return true; }};
  t.after(()=>{ delete globalThis.location; delete globalThis.document; });
  assert.equal(await fillComposer('/','other',''),'occupied');
  assert.equal(field.value,'existing');
  field.value='';
  assert.equal(await fillComposer('/c/other','other',''),'away');
  assert.equal(await fillComposer('/','line one\nline two',''),'draft');
  assert.equal(field.value,'line one\nline two');
  assert.deepEqual(actions,['insertText']);
  location.pathname='/auth/login';
  assert.equal(await fillComposer('/auth/login','other',''),'away');
});

test('rewrites are document-bound, single use, and reject passwords and stale fields', t => {
  t.mock.method(globalThis, 'setTimeout', () => {});
  const field = {tagName:'TEXTAREA', value:'alpha beta', selectionStart:6, selectionEnd:10, maxLength:-1,
    isConnected:true, matches:()=>true, closest:()=>null, focus(){}, checkVisibility:()=>true,
    setSelectionRange(a,b){assert.deepEqual([a,b],[6,10]);}};
  globalThis.document = {activeElement:field,execCommand:(verb,_,text)=>verb==='insertText' && text==='new'};
  globalThis.window = {getSelection:()=>null};
  t.after(()=>{ delete globalThis.window; delete globalThis.document; delete globalThis.heliumEdit; });
  assert.deepEqual(readContext('nonce',true),{text:'beta',clipped:false,selection:true,edit:true});
  assert.equal(replaceSelection('wrong','new'),false);
  assert.equal(replaceSelection('nonce','new'),true);
  assert.equal(replaceSelection('nonce','new'),false);
  readContext('second',true);
  field.value='changed';
  assert.equal(replaceSelection('second','new'),false);
  field.matches=s=>s==='input,textarea';
  assert.equal(readContext('password',true),null);
});

test('only a highlighted assistant reply or a specifically requested plan is imported', t => {
  globalThis.location = new URL('https://chatgpt.com/c/123');
  let assistant=false;
  const node={nodeType:1,closest:()=>assistant};
  globalThis.window={getSelection:()=>({rangeCount:1,getRangeAt:()=>({commonAncestorContainer:node}),toString:()=>'result'})};
  const payload = '{"page":"1234abcd","steps":[]}';
  globalThis.document = {querySelectorAll:()=>[{querySelector:()=>({textContent:payload})}]};
  t.after(()=>{ delete globalThis.location; delete globalThis.window; delete globalThis.document; });
  assert.equal(selectedReply('55ffffff'),'');
  assert.equal(selectedReply('1234abcd'),payload);
  assert.equal(selectedReply(),'');
  assistant=true;
  assert.equal(selectedReply(),'result');
  globalThis.location = new URL('https://example.org');
  assert.equal(selectedReply(),'');
});

const items = [{action:'fill',id:1,label:'Search'}, {action:'expand',id:2,label:'Overview'},
  {action:'open',id:3,label:'More',href:'https://example.org/secret?private=value'}];
const plan = (steps, page='7af') => JSON.stringify({steps,page});

test('an entire plan must validate against the local inventory before review', () => {
  const labels=describeControls(items);
  const prompt=guidePrompt('Help me browse',labels,'7af');
  assert.ok(prompt.includes('example.org'));
  assert.ok(!prompt.includes('private') && !prompt.includes('secret'));
  const steps = [{action:'find',text:'Summary'}, {action:'scroll',direction:'down'},
    {action:'expand',id:2}, {action:'fill',id:1,text:'Sky blue'}, {action:'open',id:3}];
  const reviewed=parsePlan('```json\n'+plan(steps)+'\n```','7af',items);
  assert.deepEqual(reviewed.map(x=>x.step),steps);
  assert.equal(reviewed.at(-1).detail,items[2].href);
  assert.equal(reviewed[3].detail,'Sky blue');
  assert.equal(runControl('missing',steps[0],null),false);
});

test('invented targets, arbitrary commands, cross-page plans and partial plans are rejected', () => {
  const open={action:'open',id:3};
  for (const invalid of ['bad json','{}',plan([]),plan([open],'other'),plan([open,open]),
    plan([{...open,url:'https://example.org'}]),plan([{action:'submit',id:1}]),plan([{action:'script',text:'unsafe'}]),
    plan([{action:'fill',id:2,text:'a'}]),plan([{action:'fill',id:1,text:'a'.repeat(1501)}]),
    plan([{action:'fill',id:1,text:'\u202ehidden'}]),plan([{action:'scroll',direction:'sideways'}]),
    plan([null]),plan([open,{}]),plan([{action:'expand',id:55}]),plan([{action:'find',text:'abc'},{action:'delete'}]),
    plan(Array(6).fill({action:'scroll',direction:'up'}))]) {
    assert.throws(()=>parsePlan(invalid,'7af',items), /plan|supported action/);
  }
});

test('only the chosen screenshot destination can request site access', async () => {
  assert.deepEqual(accessFor('google').origins,['https://www.google.com/*','https://lens.google.com/*']);
  assert.deepEqual(accessFor('perplexity').origins,['https://www.perplexity.ai/*']);
  assert.deepEqual(accessFor('chatgpt'),chatAccess);
  assert.throws(()=>accessFor('constructor'));
  for (const id of Object.keys(providers)) {
    const denied={permissions:{async request(spec){assert.deepEqual(spec,accessFor(id));return false;}}};
    await assert.rejects(runShot(denied,{id:1},id,'private',{},()=>{}),/declined/);
  }
});

test('screenshot tab stays in the background and a redirected or active destination receives nothing', async () => {
  for (const id of Object.keys(providers)) {
    const shot={id:1,windowId:2,image:'data:image/png;base64,AAA='};
    const fixture = {
      permissions:{request:async()=>true}, storage:{local:{set:async data=>assert.deepEqual(data,{shotProvider:id})}},
      tabs:{
        async create(opts){assert.deepEqual(opts,{url:providers[id].url,windowId:2,active:false});return {id:3};},
        async get(tabId){return {id:tabId,windowId:2,active:tabId===1,url:'https://example.org/'};}
      }
    };
    await assert.rejects(runShot(fixture,shot,id,'private',{},()=>{}),/Sign in/);
    fixture.tabs.get=async tabId=>({id:tabId,windowId:2,active:true,url:providers[id].url});
    await assert.rejects(runShot(fixture,shot,id,'private',{},()=>{}),/in use/);
  }
});

test('the image bridge fails closed for login pages, wrong origins and existing chats', t=>{
  globalThis.document={visibilityState:'hidden'};
  t.after(()=>{delete globalThis.location; delete globalThis.document;});
  for(const url of ['https://chatgpt.com/auth/login','https://chatgpt.com.evil.example/','https://chatgpt.com/c/existing']) {
    globalThis.location=new URL(url);
    globalThis.document.querySelectorAll=()=>[];
    assert.ok(providerStep('chatgpt','attach','nonce','prompt','data:image/png;base64,AAA=').error);
  }
});
