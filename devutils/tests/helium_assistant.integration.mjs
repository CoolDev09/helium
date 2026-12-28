// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.
// Run in Xvfb on an isolated runner with Playwright's bundled Chromium.
// Every page is a local fixture. No real provider requests or accounts.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {chromium} from 'playwright';

const base = 'https://helium.invalid/';
const read = file => readFileSync(resolve(process.env.SOURCE_DIR,file),'utf8');
const actions = read('actions.js').replaceAll('export ', '');
const context = await chromium.launchPersistentContext('',{
  channel:'chromium',headless:false,viewport:{width:1024,height:700},
  args:['--disable-extensions','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']
});
context.setDefaultTimeout(16000);
const page = context.pages()[0];
const shots = [];
const chats = [];
let failure = '';
function mockChat(chat) {
  return '<!doctype html><main><form><textarea id="'+(chat?'prompt-textarea':'ask-input')+'"></textarea>'+
    '<input type="file" accept="image/*"><button type="submit" aria-label="Submit" data-testid="send-button">Send</button></form></main>'+
    '<script>const field=document.querySelector("textarea"), file=document.querySelector("input");'+
    'file.onchange=()=>{const x=document.createElement("button");x.type="button";x.setAttribute("aria-label","Remove file");x.textContent=file.files[0].name;file.parentNode.append(x)};'+
    'document.querySelector("form").onsubmit=async e=>{e.preventDefault();'+
    'if(!file.files.length){const reply=document.createElement("article");reply.textContent="Sidebar reply "+field.value;field.value="";document.querySelector("main").append(reply);return}'+
    'const pic=await createImageBitmap(file.files[0]);const el=document.createElement("div");'+
    'el.className="prose";el.setAttribute("data-message-author-role","assistant");'+
    'el.textContent="Reply "+field.value+" "+pic.width+"x"+pic.height;document.querySelector("main").append(el);'+
    'console.log("SENT "+field.value)};</script>';
}
await context.route('**/*',async route=>{
  const url = new URL(route.request().url());
  if (url.origin + '/' === base) {
    const file=url.pathname.slice(1);
    if (!/^[a-z]+\.(js|html|css)$/.test(file)) return route.abort();
    // Substitute only the Chromium IPC transport. All UI and page actions
    // come from the production resources. Use no extension APIs.
    const body = file === 'cr.js' ? 'export const sendWithPromise = window.fixtureRequest;' :
      read(file).replace('chrome://resources/js/cr.js','./cr.js');
    return route.fulfill({body,contentType:file.endsWith('js') ? 'text/javascript' :
      file.endsWith('css') ? 'text/css' : 'text/html'});
  }
  if (route.request().resourceType() !== 'document') return route.abort();
  let body;
  if (failure==='login') body='<main role="dialog">Sign in to upload files</main>';
  else if (failure==='400') body='<title>Error 400 (Bad Request)</title><p>Malformed or illegal request</p>';
  else if (failure==='loading') body='<main>Loading</main>';
  else if (url.hostname === 'test.invalid') body='<!doctype html><main><h1>Page to capture</h1><p>Sample</p></main>';
  else if (['chatgpt.com','www.perplexity.ai'].includes(url.hostname)) body=mockChat(url.hostname==='chatgpt.com');
  else if (url.hostname === 'www.google.com') {
    if (url.pathname === '/') body='<input type=file accept="image/*" name=encoded_image onchange="location.href=\'/search?vsrid=mock-image\'">';
    else if (failure==='no-session') {
      assert.equal(url.searchParams.has('q'),false);
      body='<form action="/search"><input name="q" placeholder="Add to your search"></form>';
    }
    else body='<form action="/search"><input type="hidden" name="vsrid" value="mock-image"><input name="q" placeholder="Add to your search"></form>'+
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

const active={id:1,windowId:1,documentId:'source',url:'https://test.invalid/',active:true};
let target, job, closed=false, guideCode, guest, showing=false, login=false;
const embedded=()=>({id:-1,documentId:'chat',windowId:1,active:showing,
  visible:showing,embedded:true,status:'loading',url:guest.url()});
const approved=[];
await page.exposeFunction('fixtureRequest',async (message,op,data) => {
  assert.equal(message,'helium');
  switch(op) {
    case 'options': return {enter:'bing',shiftEnter:'duckduckgo',ctrlEnter:'google',altS:'capture',provider:'perplexity'};
    case 'home':
      job={tabId:1,documentId:active.documentId,task:data.task,selection:data.text,fromHome:true};
      return true;
    case 'take': {
      const result=job;
      job=null;
      return result;
    }
    case 'active': return active;
    case 'snapshot': return page.evaluate(()=>{
      const canvas=document.createElement('canvas');
      canvas.width=1024;canvas.height=700;
      canvas.getContext('2d').fillRect(40,40,300,200);
      return canvas.toDataURL();
    });
    case 'resize':
      assert.equal(data.w,200);
      assert.equal(data.h,120);
      await page.setViewportSize({width:374,height:Math.max(data.height,165)});
      return true;
    case 'release':
    case 'close':
      if (target) await target.close();
      target=null;
      closed=op==='close';
      return true;
    case 'sidebar':
      if(data.mode==='reset') {
        if (guest) await guest.close();
        guest=null;
        return true;
      }
      showing=data.mode==='show';
      if (!showing) { await page.bringToFront(); return true; }
      if (!guest) {
        guest=await context.newPage();
        await guest.goto('https://chatgpt.com/');
      }
      await guest.bringToFront();
      return embedded();
    case 'open':
      if (data.window) {
        assert.equal(data.url,'https://chatgpt.com/auth/login');
        login=true;
        return true;
      }
      assert.ok(!target);
      assert.ok(data.provider);
      target=await context.newPage();
      await page.bringToFront();
      await target.goto(data.url);
      return {id:2};
    case 'activate':
      assert.equal(data.id,active.id);
      return true;
    case 'tab':
      if (data.id===-1) return embedded();
      return data.id===1 ? active : {id:2,documentId:'fixture',windowId:1,active:false,url:target.url()};
    case 'page':
      if(data.id===-1) {
        assert.ok(['startDraft','draftStatus','cancelDraft'].includes(data.action));
        if (data.action!=='cancelDraft') {
          assert.ok(showing);
          assert.equal(data.sourceId,active.id);
          assert.equal(data.sourceDocument,active.documentId);
          assert.equal(data.sourceUrl,active.url);
        }
        assert.equal(data.documentId,'chat');
        return guest.evaluate('(() => {\n'+actions+'\nreturn '+data.action+'(...'+JSON.stringify(data.args)+');})()');
      }
      if (data.id===active.id) {
        assert.equal(data.documentId,active.documentId);
        if (data.action==='listControls') {
          guideCode=data.args[0].slice(0,8);
          return [{id:1,action:'fill',label:'Search'},{id:2,action:'expand',label:'Details'}];
        }
        assert.equal(data.action,'runControl');
        assert.equal(data.args[0].slice(0,8),guideCode);
        approved.push(data.args[1]);
        return true;
      }
      assert.equal(data.action,'providerStep');
      assert.equal(data.id,2);
      return target.evaluate('(() => {\n'+actions+'\nreturn providerStep(...'+JSON.stringify(data.args)+');})()');
    default: throw Error('Unknown operation '+op);
  }
});
try {
  await page.goto(base+'home.html');
  await page.waitForFunction(()=>document.querySelector('#query').placeholder.startsWith('Search Bing'));
  assert.equal((await page.locator('#google').innerText()).includes('DuckDuckGo'),true);
  assert.equal((await page.locator('#chatgpt').innerText()).includes('Google'),true);
  await page.locator('#query').fill('mechanics');
  await page.locator('[data-task=study]').click();
  await page.waitForFunction(()=>document.querySelector('#landscape').children.length>0);
  assert.equal(job?.task,'study');
  await page.goto(base+'panel.html');
  await page.waitForFunction(()=>document.querySelector('#question').value.endsWith('mechanics'));
  console.log('PASS new tab to assistant, with extensions disabled');
  job={tabId:1,documentId:active.documentId,task:'ask',selection:'rainbow',fromHome:false};
  await page.waitForFunction(()=>document.querySelector('#excerpt').value==='rainbow');
  await page.locator('#guide').click();
  await page.locator('#plan').click();
  const steps=[{action:'fill',id:1,text:'rainbow'},{action:'expand',id:2}];
  await page.locator('#json').fill(JSON.stringify({page:'expired',steps}));
  await page.locator('#loadPlan').click();
  assert.match(await page.locator('#stepError').innerText(),/No steps have run/);
  await page.locator('#json').fill(JSON.stringify({page:guideCode,steps}));
  await page.locator('#loadPlan').click();
  await page.locator('#run').evaluate(el=>el.click());
  assert.deepEqual(approved,[]);
  await page.locator('#run').click();
  await page.waitForFunction(()=>document.querySelector('#number').innerText==='Step 2 of 2');
  await page.locator('#cancelPlan').click();
  assert.deepEqual(approved,[steps[0]]);
  assert.equal(await page.locator('#guideBar').isVisible(),false);
  console.log('PASS guide rejects stale plans and scripted approvals, runs just the approved step, and cancels');
  await page.locator('#question').fill('keep me');
  job={tabId:1,documentId:active.documentId,task:'ask',selection:'original excerpt',fromHome:false};
  await page.waitForFunction(()=>document.querySelector('#excerpt').value==='original excerpt');
  await page.locator('#question').fill('keep me');
  active.documentId='source-after-reload';
  await page.waitForFunction(()=>document.querySelector('#attachment').hidden);
  assert.equal(await page.locator('#question').inputValue(),'keep me');
  job={tabId:1,documentId:'source',task:'ask',selection:'stale',fromHome:false};
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Select the text again'));
  assert.equal(await page.locator('#excerpt').inputValue(),'');
  await page.locator('#settings').click();
  assert.equal(await page.locator('#reply').inputValue(),'sidebar');
  await page.locator('#account').click();
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Finish signing'));
  assert.ok(login);
  assert.deepEqual(shots,[]);
  await page.locator('#submit').click();
  await page.waitForFunction(()=>document.querySelector('#chatStatus').innerText.includes('Review and send'));
  assert.equal(await guest.locator('textarea').inputValue(),'keep me');
  assert.equal(await guest.locator('article').count(),0);
  await guest.locator('button[type=submit]').click();
  assert.equal(await guest.locator('article').innerText(),'Sidebar reply keep me');
  await page.locator('#tools').click();
  await page.locator('#resume').click();
  await page.waitForFunction(()=>!document.querySelector('#chatBar').hidden);
  assert.equal(await guest.locator('article').innerText(),'Sidebar reply keep me');
  assert.deepEqual(shots.splice(0),['chatgpt.com']);
  await page.locator('#tools').click();
  await page.locator('#reset').click();
  await page.waitForFunction(()=>document.querySelector('#follow').hidden);
  console.log('PASS reload invalidates excerpts, direct sign-in, sidebar review and same conversation');
  await page.goto(base+'snip.html');
  await page.locator('dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({state:'detached'});
  assert.deepEqual(shots,[]);
  assert.ok(closed);
  closed=false;
  await page.reload();
  await page.locator('dialog[open]').waitFor();
  await page.mouse.move(80,80);
  await page.mouse.down();
  await page.mouse.move(280,200,{steps:8});
  await page.mouse.up();
  const frame = page;
  const question=frame.locator('#queryShot');
  await question.waitFor();
  assert.equal(await frame.locator('[data-provider=perplexity]').getAttribute('aria-pressed'),'true');
  await frame.waitForFunction(()=>document.querySelector('#crop').naturalWidth>0);
  assert.deepEqual(shots,[]);
  assert.deepEqual(await frame.locator('#crop').evaluate(img=>[img.naturalWidth,img.naturalHeight]),[200,120]);
  console.log('PASS actual screenshot crop and no traffic before Ask');
  for (const [provider,mode,expected] of [['perplexity','login',/Sign in to Perplexity/],['google','400',/400/],['google','no-session',/could not keep the image/],['chatgpt','loading',/Cancelled/]]) {
    failure=mode;
    await frame.locator('[data-provider='+provider+']').click();
    await question.fill('rainbow');
    await frame.locator('#sendShot').click();
    if(mode==='loading') {
      await frame.locator('#view').waitFor();
      await frame.locator('#cancel').click();
    }
    await frame.locator('#retry').waitFor({timeout:8000});
    assert.match(await frame.locator('#progress').innerText(),expected);
    assert.equal(await question.inputValue(),'rainbow');
    assert.equal(await frame.locator('#crop').evaluate(img=>img.naturalWidth),200);
    assert.deepEqual(chats,[]);
  }
  await frame.locator('[data-provider=google]').click();
  assert.equal(await frame.locator('#result').isVisible(),false);
  assert.match(await frame.locator('#sendShot').getAttribute('aria-label'),/Google Lens/);
  await frame.locator('[data-provider=chatgpt]').click();
  assert.equal(await frame.locator('#copyCrop').isVisible(),true);
  assert.match(await frame.locator('#progress').innerText(),/Cancelled/);
  failure='';
  console.log('PASS login, malformed image request and cancel keep the crop and question');
  for(const id of ['chatgpt','perplexity','google']){
    await frame.locator('[data-provider='+id+']').click();
    await question.fill('test-'+id);
    await frame.locator(id==='chatgpt'?'#retry':'#sendShot').click();
    const answer=frame.locator('#answer');
    // The tab link is available during handoff. Only the end of the job unblocks editing.
    await frame.waitForFunction(()=>!document.querySelector('#queryShot').readOnly);
    if(!await answer.isVisible())throw new Error(await frame.locator('#progress').innerText());
    await frame.locator('#view').waitFor();
    assert.equal(await answer.innerText(),id==='google'?'Matching image description for test-google':'Reply test-'+id+' 200x120');
    assert.equal(page.url(),base+'snip.html');
    console.log('PASS '+id+' background image, query and inline result');
  }
  assert.deepEqual(chats,['SENT test-chatgpt','SENT test-perplexity']);
  await frame.locator('#dismiss').click();
  await page.waitForTimeout(600);
  assert.equal(context.pages().length,1);
  console.log('PASS no duplicate sends, no abandoned tabs');
} catch (error) {
  console.log('Page state',await page.locator('body').innerText({timeout:1000}).catch(()=>'unavailable'));
  throw error;
} finally {await context.close();}
