// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.
// Run with Node 24 or newer. No network or credentials needed.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {
  destination, webAddress, handoff, promptText, pixels, requestBody, answerText, openBeside,
  searchEngine, signIn, apps, withApps
} from '../../chromium/chrome/browser/resources/helium_assistant/core.js';
import {
  chatPath, transfer
} from '../../chromium/chrome/browser/resources/helium_assistant/bridge.js';
import {
  describeControls, guidePrompt, parsePlan
} from '../../chromium/chrome/browser/resources/helium_assistant/guide.js';
import {providers,runShot} from '../../chromium/chrome/browser/resources/helium_assistant/providers.js';

const root = new URL('../../', import.meta.url);
const dir = 'chromium/chrome/browser/resources/helium_assistant/';
const read = name => readFileSync(new URL(name, root), 'utf8');
import {fillComposer, readContext, replaceSelection, selectedReply, runControl, providerStep, startDraft, draftStatus, cancelDraft}
  from '../../chromium/chrome/browser/resources/helium_assistant/actions.js';
const native = read('chromium/chrome/browser/ui/views/frame/helium_assistant.cc');
const component = read('patches/helium/core/ask-chatgpt.patch');

test('Helium patches no longer depend on the retired assistant extension', () => {
  const patches = new URL('patches/helium/', root);
  for (const file of readdirSync(patches, {recursive:true})) {
    if (!file.endsWith('.patch')) continue;
    const additions = readFileSync(new URL(file.replaceAll('\\', '/'), patches), 'utf8')
      .split('\n').filter(line => line.startsWith('+')).join('\n');
    assert.doesNotMatch(additions, /\b(?:IsUserFacingComponent|kAskChatGPTId(?:Hashed)?)\b/, file);
  }
});

test('the two search surfaces use the same three shortcuts and exact encoding', () => {
  const patch = read('patches/helium/core/search/enter-search-shortcuts.patch');
  assert.ok(patch.includes('control && !shift && !alt && !command'));
  assert.ok(patch.includes('shortcut == SearchShortcut::kNone &&'));
  assert.ok(patch.includes('!control || ctrl_search'));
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
  assert.doesNotMatch(native, /mail\.|drive\.|calendar\.|googleapis/);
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

test('web replies request a native split only for eligible tabs', async () => {
  const host = {open:(url,options) => options};
  const url = 'https://chatgpt.com/';
  assert.deepEqual(await openBeside(host,{id:12},url),{id:12});
  for (const settings of [{pinned:true},{splitViewId:0}]) {
    assert.deepEqual(await openBeside(host,{id:12,...settings},url),{});
  }
});

test('desktop assistant is registered as browser WebUI with no extension package or API', () => {
  const files = readdirSync(new URL(dir,root));
  assert.ok(!files.includes('manifest.json') && !files.includes('worker.js'));
  assert.doesNotMatch(component.split('\n').filter(line=>line.startsWith('+')).join('\n'), /component_extension|kAskChatGPTId|extensions\/|_MANIFEST_JSON/);
  assert.match(component,/helium_assistant::Register\(map\)/);
  assert.match(component,/helium_assistant\.cc/);
  assert.match(native,/DefaultWebUIConfig<AssistantUI>/);
  assert.ok(read('patches/helium/ui/always-use-better-ntp.patch').includes('+    const GURL local_url("chrome://helium-assistant/");'));
  for (const file of files) {
    const resource = 'IDR_HELIUM_' + file.replace('.','_').toUpperCase();
    assert.ok(component.includes('name="'+resource+'" file="resources/helium_assistant/'+file+'"'),file);
    assert.ok(native.includes(resource),file);
    assert.doesNotMatch(read(dir+file),/chrome\.(?:runtime|tabs|scripting|permissions|storage|sidePanel|commands|action|contextMenus)|chrome-extension:\/\//);
  }
  for (const key of ['A','W','S']) assert.ok(component.includes('case ui::VKEY_'+key+':'));
  assert.match(component,/assistant_submenu_\.AddItem/);
  assert.match(component,/SetVectorIcon\(vector_icons::kChatSparkIcon\)/);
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

test('browser only runs packaged operations for a matching document and profile', () => {
  assert.match(native,/IsRegularProfile\(\)/);
  assert.match(native,/String\(data, "documentId"\) != document/);
  assert.match(native,/ISOLATED_WORLD_ID_CHROME_INTERNAL/);
  assert.match(native,/if \(!self\) \{\s*if \(op != "home"/);
  assert.match(native,/!self->Owns\(tab\)/);
  assert.match(native,/!viewed_ && tab != Active\(\)/);
  const code = read(dir+'actions.js').replaceAll('export ', '');
  for (const op of ['readContext','replaceSelection','listControls','runControl','startDraft','draftStatus','cancelDraft','selectedReply','providerStep']) {
    assert.ok(native.includes('action == "'+op+'"') || native.includes('action != "'+op+'"'));
    assert.equal(Function(code+'\nreturn typeof '+op)(),'function');
  }
  assert.match(read(dir+'panel.js'),/!event\.isTrusted \|\| !next/);
});

test('draft completion is polled once per token without re-inserting text', async () => {
  assert.equal(startDraft('request','/','hello',''),'pending');
  assert.equal(draftStatus('wrong'),'unavailable');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cancelDraft('request'),true);
  assert.equal(draftStatus('request'),'unavailable');
  assert.equal(globalThis.heliumDraft,undefined);
});

test('only an active first-party ChatGPT composer in this window can receive drafts', async () => {
  const tab = {id:5, url:'https://chatgpt.com/c/abc-123', active:true, windowId:7, status:'complete'};
  const calls = [];
  let current;
  const browser = {
    tab:async () => current,
    async page(target,action,[token,...args]) { calls.push({target,action,args}); return {result:'draft'}; }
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
  assert.deepEqual(calls,[{target:tab,action:'startDraft',args:['/c/abc-123','prompt','']}]);
});

test('web handoff fills an empty composer once and never sends or replaces a draft', async t => {
  const field = {tagName:'TEXTAREA', value:'existing', isConnected:true, checkVisibility:()=>true,
    closest:()=>null, getAttribute:()=>null, focus(){ document.activeElement = field; }};
  const actions = [];
  globalThis.location = new URL('https://chatgpt.com/');
  globalThis.document = {visibilityState:'visible', querySelectorAll(selector){
    assert.ok(selector.includes('#mobile-composer-prompt')); return [{checkVisibility:()=>false},field];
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

test('a capture has exactly three destinations and cannot open an arbitrary URL', async () => {
  assert.deepEqual(providers.google.origins,['https://www.google.com','https://lens.google.com']);
  assert.deepEqual(providers.perplexity.origins,['https://www.perplexity.ai']);
  assert.deepEqual(providers.chatgpt.origins,['https://chatgpt.com']);
  await assert.rejects(runShot({},{id:1},'constructor','private',{},()=>{}),/Choose/);
  assert.match(native,/!ProviderOrigin\(destination, provider\)/);
  assert.match(native,/ui::mojom::WindowOpenDisposition/);
  assert.match(native,/Disposition::kNewBackgroundTab/);
  assert.match(native,/Disposition::kNewSplitView/);
});

test('redirected, activated, previously viewed or split destinations receive nothing', async () => {
  for (const id of Object.keys(providers)) {
    const shot={id:1,windowId:2,image:'data:image/png;base64,AAA='};
    const fixture = {
      async open(url,opts){assert.equal(url,providers[id].url);assert.deepEqual(opts,{provider:id});return {id:3};},
      async tab(tabId){return {id:tabId,windowId:2,active:tabId===1,url:'https://example.org/'};}
    };
    await assert.rejects(runShot(fixture,shot,id,'private',{},()=>{}),/Sign in/);
    for (const use of [{active:true},{viewed:true},{splitViewId:0}]) {
      fixture.tab=async tabId=>tabId===1 ? {...shot,active:true} : {id:3,windowId:2,url:providers[id].url,...use};
      await assert.rejects(runShot(fixture,shot,id,'private',{},()=>{}),/in use/);
    }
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

test('provider readiness sends no data and delivery waits for a verified attachment', async t => {
  const target = {id:2,url:'https://chatgpt.com/',windowId:5,status:'loading',active:false};
  const source = {id:1,windowId:5,active:true,image:'data:image/png;base64,AA=='};
  const sent = [], job = {};
  const host = {
    open:async()=>target,
    tab:async id=>id===1 ? source : target,
    async page(tab,action,[provider,phase,token,query,image]) {
      sent.push({phase,query,image});
      if (phase==='ready') return {result:{next:'attach'}};
      if (phase==='attach') return {result:{next:'submit'}};
      return {result:{error:'Upload rejected'}};
    }
  };
  await assert.rejects(runShot(host,source,'chatgpt','identify',job,()=>{}),/Upload rejected/);
  assert.deepEqual(sent,[
    {phase:'ready',query:'',image:null},
    {phase:'attach',query:'identify',image:source.image},
    {phase:'submit',query:'identify',image:null}
  ]);
});

test('a sign-in-only ChatGPT composer cannot receive a question or image', t=>{
  const locked = {querySelector:sel=>sel.includes('log in')?{}:null};
  const field = {tagName:'TEXTAREA',isConnected:true,checkVisibility:()=>true,
    getClientRects:()=>[1],getAttribute:()=>null,closest:()=>locked,value:''};
  globalThis.location=new URL('https://chatgpt.com/');
  globalThis.document={readyState:'complete',querySelectorAll:s=>s.includes('#mobile-composer-prompt')?[field]:[]};
  t.after(()=>{delete globalThis.location;delete globalThis.document;});
  assert.match(providerStep('chatgpt','ready','token','',null).error,/Sign in/);
  assert.equal(field.value,'');
  assert.equal(globalThis.heliumScreenshot,undefined);
});

test('the Settings page, profile registry and typed allowlist agree', () => {
  const html = read('chromium/chrome/browser/resources/settings/appearance_page/appearance_behavior_page.html');
  const patch = read('patches/helium/settings/assistant-preferences.patch');
  const keys = Array.from(html.matchAll(/pref-key="(helium\.assistant\.\w+)"/g), m=>m[1]);
  assert.equal(new Set(keys).size,39);
  for (const key of keys) {
    const type = patch.includes('RegisterBooleanPref("'+key+'"') ? 'Boolean' : 'String';
    assert.ok(patch.includes('Register'+type+'Pref("'+key+'"'),key);
    assert.ok(patch.includes('["'+key+'"] = settings_api::PrefType::k'+type),key);
  }
  assert.doesNotMatch(patch,/api.?key|password|secret/i);
});

test('all three new-tab search bindings accept independent overrides and keep URLs intact', () => {
  for (const engine of ['duckduckgo','chatgpt','bing','google','perplexity']) {
    const config = {enter:engine,shiftEnter:engine,ctrlEnter:engine};
    for (const modifiers of [{},{shiftKey:true},{ctrlKey:true}]) {
      assert.equal(searchEngine(modifiers,config),engine);
      assert.equal(destination('https://example.org/a',engine),'https://example.org/a');
      const result = new URL(destination('a&b + ?#',engine));
      assert.equal(result.searchParams.get('q'),'a&b + ?#');
      assert.ok(result.hostname.includes(engine), result.hostname);
    }
    assert.equal(searchEngine({ctrlKey:true,shiftKey:true},config),null);
  }
  assert.equal(searchEngine({ctrlKey:true},{ctrlEnter:'unknown'}),'chatgpt');
});

test('selection search is native, opt-in per query, and independently configurable', () => {
  const menu = component.split('+++ b/chrome/browser/renderer_context_menu/render_view_context_menu.cc')[1]
    .split('--- a/')[0].split('\n').filter(x=>x.startsWith('+')).map(x=>x.slice(1)).join('\n');
  const show = menu.slice(menu.indexOf('const bool assistant_allowed'),menu.indexOf('if (id >= kSelectionSearchMenu'));
  assert.match(show,/IsRegularProfile\(\).*?!IsPasswordField\(\)/);
  assert.match(show,/!params_\.selection_text\.empty\(\)/);
  assert.match(show,/!selection_query_\.empty\(\)/);
  assert.match(show,/GetBoolean\(service\.pref\)/);
  assert.match(show,/if \(selection_search_menu_\.GetItemCount\(\)\)/);
  assert.match(show,/u"Search selection with"/);
  assert.doesNotMatch(show,/OpenURL|SelectionQueryUrl|ShouldAllowSearchWith/);
  assert.match(menu,/IsSearchAllowedByPolicy\(\)/);
  assert.match(menu,/IsOpenLinkAllowedByDlp/);
  assert.match(menu,/GetIndexOfCommandId\(id\).has_value/);
  assert.match(menu,/net::AppendOrReplaceQueryParameter/);
  assert.match(menu,/GURL\(service.endpoint\), "q", base::UTF16ToUTF8\(selection\)/);
  const click = menu.slice(menu.indexOf('if (id >= kSelectionGoogle'),menu.indexOf('if (id >= kAssistantCapture'));
  assert.match(click,/!IsCommandIdEnabled\(id\)/);
  assert.match(click,/ShouldAllowSearchWith[\s\S]*tab->OpenURL/);
  assert.match(click,/helium\.assistant\.selectionTarget/);
  for(const name of ['Google','ChatGPT','Perplexity']){
    assert.ok(menu.includes('u"'+name+'", "helium.assistant.selection'+name+'"'));
    const line = menu.split('u"'+name+'", "helium.assistant.selection'+name+'"')[1].split('}')[0];
    const url = new URL(line.split('"').filter((_,i)=>i%2).join(''));
    const query = 'C++ & 3.14? é/東京 #'+name;
    url.searchParams.set('q', query);
    assert.equal(url.href.replaceAll('+','%20'),destination(query,name.toLowerCase()));
  }
  for(const target of ['NewForegroundTab','NewBackgroundTab','CurrentTab']){
    assert.ok(click.includes('Disposition::k'+target));
  }
});

test('Helium commands are excluded from Chromium-only command recording', () => {
  const handler = component.slice(component.indexOf('void RenderViewContextMenu::ExecuteCommand('));
  assert.match(handler, /if \(id < kAssistantMenu \|\| id > kSelectionPerplexity\) \{\n\+    RenderViewContextMenuBase::ExecuteCommand/);
  assert.ok(handler.includes('tasks.at(id - kAssistantCapture)'));
  assert.ok(handler.includes('params_.selection_text'));
  assert.ok(native.includes('frame != contents->GetPrimaryMainFrame()'));
  assert.ok(native.includes('const GURL& url = frame->GetLastCommittedURL()'));
});

test('dropdown properties have typed Polymer class members', () => {
  const ts = read('chromium/chrome/browser/resources/settings/appearance_page/appearance_behavior_page.ts');
  const names = Array.from(ts.matchAll(/^      (\w+_): \{/gm),m=>m[1]);
  assert.equal(names.length,9);
  for (const name of names) assert.ok(ts.includes('protected declare '+name+': DropdownMenuOptionList;'),name);
});

test('surface provider failures before sending or testing for a changed draft', t => {
  t.after(()=>{delete globalThis.location;delete globalThis.document;});
  globalThis.location = new URL(providers.perplexity.url);
  globalThis.document = {title:'Search',body:{innerText:'Sign in to upload files'},querySelectorAll:()=>[]};
  for (const phase of ['ready','attach','submit','read']) {
    assert.match(providerStep('perplexity',phase,'unique','rainbow',null).error,/Sign in to Perplexity/);
  }
  globalThis.location = new URL('/upload',providers.google.url);
  globalThis.document.title = 'Error 400 (Bad Request)';
  assert.match(providerStep('google','read','unique','rainbow',null).error,/400/);
});

function shotFixture(t, provider, respond, timeout) {
  let time = 1000;
  t.mock.method(Date, 'now', () => time);
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => {
    time += ms;
    queueMicrotask(callback);
  });
  const source = {id:1,windowId:5,active:true,image:'data:image/png;base64,AA=='};
  const target = {id:2,windowId:5,active:false,documentId:'initial',url:providers[provider].url};
  const calls = [], updates = [], job = {timeout};
  const host = {
    open: async () => target,
    tab: async id => id===source.id ? source : target,
    async page(tab, action, [id, phase, token, question, image]) {
      assert.equal(action,'providerStep');
      assert.equal(id,provider);
      calls.push({phase,token,question,image});
      return {result:respond(phase,job,target)};
    }
  };
  const run = () => runShot(host,source,provider,'rainbow',job,msg=>updates.push(msg));
  return {run,calls,updates};
}

test('a stalled upload reports a timeout without attaching twice or pressing Send', async t => {
  const {run,calls,updates} = shotFixture(t,'chatgpt',phase =>
    phase==='ready' ? {next:'attach'} : phase==='attach' ? {next:'submit'} : {wait:true});
  await assert.rejects(run(),/image upload.*not ready.*not sent/);
  assert.equal(calls.filter(c=>c.image).length,1);
  assert.ok(calls.every(c=>c.phase!=='read'));
  assert.ok(!updates.some(m=>m.done));
});

test('a draft left behind by Send is never treated as an answer or submitted again', async t => {
  const {run,calls,updates} = shotFixture(t,'perplexity',phase =>
    phase==='read' ? {draft:true} : {next:({ready:'attach',attach:'submit',submit:'read'})[phase]});
  await assert.rejects(run(),/sending was not confirmed/);
  assert.equal(calls.filter(c=>c.phase==='submit').length,1);
  assert.equal(calls.filter(c=>c.image).length,1);
  assert.equal(new Set(calls.map(c=>c.token)).size,1);
  assert.ok(updates.some(m=>m.status.includes('Draft is still in Perplexity')));
  assert.ok(!updates.some(m=>m.done||m.text));
});

test('cancellation during a pending upload prevents a late callback from sending', async t => {
  const {run,calls,updates} = shotFixture(t,'chatgpt',(phase,job) => {
    if (phase==='ready') return {next:'attach'};
    job.cancelled = true;
    return {next:'submit'};
  });
  await run();
  assert.deepEqual(calls.map(c=>c.phase),['ready','attach']);
  assert.ok(!updates.some(m=>m.done||m.status.includes('Send requested')));
});

test('a delayed Lens rejection after an upload surfaces once and never resends the crop', async t => {
  const {run,calls,updates} = shotFixture(t,'google',(phase,job,target) => {
    if (phase==='ready') return {next:'attach'};
    if (phase==='attach') {
      target.url='https://lens.google.com/upload';
      target.documentId='rejection';
      throw Error('Upload navigated');
    }
    return {error:'Google rejected the image search (400).'};
  });
  await assert.rejects(run(),/400/);
  assert.equal(calls.filter(c=>c.image).length,1);
  assert.equal(calls.at(-1).phase,'refine');
  assert.ok(!updates.some(m=>m.done||m.text));
});

test('ChatGPT uses a separate profile WebContents with no assistant bindings', () => {
  const html = read(dir+'panel.html');
  assert.match(html,/value="sidebar">ChatGPT in this sidebar/);
  assert.match(html,/>Sign in with ChatGPT</);
  assert.doesNotMatch(html,/<iframe/);
  const guest = native.slice(native.indexOf('  void ShowChat()'),native.indexOf('  base::Value DescribeChat'));
  assert.match(guest,/WebView>\(browser->GetProfile\(\)\)/);
  assert.match(guest,/https:\/\/chatgpt\.com\//);
  assert.doesNotMatch(guest,/SetUserData|Cookie|Bearer|AccessToken/);
  assert.match(native,/Document\(source\) != String\(data, "sourceDocument"\)/);
  assert.match(native,/source->GetLastCommittedURL\(\)\.spec\(\) != String\(data, "sourceUrl"\)/);
  assert.match(native,/embedded && writing && !self->showing_chat/);
});

test('stop cancels a loading sidebar handoff before any late draft poll', async () => {
  const controller=new AbortController(), calls=[];
  const source={id:9,documentId:'one',url:'https://example.org/'};
  const guest={id:-1,windowId:1,url:'https://chatgpt.com/',active:true,
    embedded:true,visible:true,documentId:'chat',status:'loading'};
  const host={
    tab:async()=>guest,
    async page(tab, action, [token], origin) {
      calls.push([action,token]);
      if (action==='startDraft') {
        assert.deepEqual(origin,source);
        controller.abort();
        return {result:'pending'};
      }
      return {result:true};
    }
  };
  assert.equal(await transfer(host,-1,1,'hello','',()=>true,source,controller.signal),'away');
  assert.deepEqual(calls.map(x=>x[0]),['startDraft','cancelDraft']);
  assert.equal(calls[1][1],calls[0][1]);
});

test('each draft step needs a matching token and a visible empty editor', t => {
  const field = {tagName:'TEXTAREA',value:'',isConnected:true,checkVisibility:()=>true,
    closest:()=>null,getAttribute:()=>null,focus(){document.activeElement=field;}};
  let mounted=false, writes=0;
  globalThis.location = new URL('https://chatgpt.com/');
  globalThis.document = {visibilityState:'visible',querySelectorAll:()=>mounted?[field]:[],
    execCommand(name, _, value) { writes++; field.value=value; return true; }};
  t.after(()=>{delete globalThis.document;delete globalThis.location;cancelDraft('a');cancelDraft('b');});
  startDraft('a','/','stale','');
  assert.equal(draftStatus('a'),'pending');
  cancelDraft('a');
  mounted=true;
  assert.equal(draftStatus('a'),'unavailable');
  assert.equal(writes,0);
  startDraft('b','/','review me','');
  assert.equal(draftStatus('b'),'pending');
  assert.equal(draftStatus('b'),'draft');
  assert.equal(draftStatus('b'),'unavailable');
  assert.equal(writes,1);
  assert.equal(field.value,'review me');
});

test('image-shaped prompt text and unrelated file controls are not proof of an upload', t => {
  const form={innerText:'screenshot.png',querySelectorAll:()=>[],querySelector:()=>null};
  const field={isConnected:true,checkVisibility:()=>true,getClientRects:()=>[1],
    closest:()=>form,innerText:'screenshot.png'};
  globalThis.location=new URL('https://chatgpt.com/');
  globalThis.document={querySelectorAll:s=>s.includes('#mobile-composer-prompt')?[field]:[]};
  globalThis.heliumScreenshot={token:'a',attached:true,field,composer:form};
  t.after(()=>{delete globalThis.location;delete globalThis.document;delete globalThis.heliumScreenshot;});
  assert.deepEqual(providerStep('chatgpt','submit','a','screenshot.png',null),{wait:true});
});

test('the three minute setting allows a reply arriving after two minutes',async t=>{
  let polls=0;
  const {run,updates}=shotFixture(t,'chatgpt',(phase,job)=>{
    if (phase==='ready') return {next:'attach'};
    if (phase==='attach') return {next:'submit'};
    if (phase==='submit') return {next:'read'};
    return ++polls<181 ? {wait:true} : {text:'A longer reply'};
  },180000);
  await run();
  assert.ok(updates.some(m=>m.done && m.text==='A longer reply'));
});

test('Lens never accepts an ambiguous upload or a text-only substitute',async t=>{
  const {run,calls}=shotFixture(t,'google',phase=>{
    if (phase==='ready') return {next:'attach'};
    throw Error('No reply');
  });
  await assert.rejects(run(),/did not confirm/);
  assert.deepEqual(calls.map(c=>c.phase),['ready','attach']);
  globalThis.document={querySelectorAll:()=>[]};
  globalThis.location=new URL('https://www.google.com/search?q=rainbow');
  t.after(()=>{delete globalThis.document;delete globalThis.location;});
  assert.match(providerStep('google','read','a','rainbow',null).error,/did not confirm/);
});

test('each address bar shortcut has a separate fallback to the native binding', () => {
  const patch=read('patches/helium/core/search/enter-search-shortcuts.patch');
  for (const k of ['addressEnter','addressShiftEnter','addressCtrlEnter']) {
    assert.ok(patch.includes('helium.assistant.'+k));
  }
  assert.match(patch,/ctrl_search = use_shortcut && control/);
  assert.match(patch,/if \(use_shortcut && \(ctrl_search/);
});
