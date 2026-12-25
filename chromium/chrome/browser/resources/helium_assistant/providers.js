// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

// Helium rewrites literal Google domains during packaging. Keep these exact
// public hosts paired with the optional origins in the manifest.
const google = ['https://www.google','com'].join('.');
const lens = ['https://lens.google','com'].join('.');
export const providers = {
  google:{name:'Google Lens',url:google+'/?hl=en',origins:[google,lens]},
  chatgpt:{name:'ChatGPT',url:'https://chatgpt.com/',origins:['https://chatgpt.com']},
  perplexity:{name:'Perplexity',url:'https://www.perplexity.ai/',origins:['https://www.perplexity.ai']}
};

export function accessFor(id) {
  if (!Object.hasOwn(providers,id)) throw new Error('Choose a screenshot service.');
  return {origins:providers[id].origins.map(origin=>origin+'/*')};
}

// Executed in an isolated world in one newly opened, inactive tab. A single
// call performs at most one step. Never fill an existing chat, search through
// history, read account cookies, or resubmit on a navigation or timeout.
export function providerStep(id, phase, token, question, image) {
  const allowed = {
    google:[['https://www.google','com'].join('.'),['https://lens.google','com'].join('.')],
    chatgpt:['https://chatgpt.com'],perplexity:['https://www.perplexity.ai']
  };
  const blocked = {error:'Check the provider tab for sign-in or a permission prompt.'};
  const wait = {wait:true};
  const chat = id === 'chatgpt', google = id === 'google';
  const path = location.pathname, origin = location.origin;
  if (!Object.hasOwn(allowed,id) || !allowed[id].includes(origin)) return blocked;
  const first = path === '/' && origin === allowed[id][0] &&
    (!location.search || (google && location.search === '?hl=en'));
  const results = google ? /^\/(?:search|v3\/results)\/?$/.test(path) :
    chat ? /^\/c\/[\w-]+\/?$/.test(path) : /^\/search\/[\w.-]+\/?$/.test(path);
  if (!first && !results) return blocked;
  const one = (selector,root=document) => root.querySelector(selector);
  const all = (selector,root=document) => [...root.querySelectorAll(selector)];
  const visible = el => !!el?.isConnected && el.checkVisibility({visibilityProperty:true,opacityProperty:true}) &&
    el.getClientRects().length > 0;
  const find = (selector,root=document) => all(selector,root).find(visible);
  const normalize = value => (value || '').replace(/\s+/gu,' ').trim();
  const contents = el => 'value' in el ? el.value : el.innerText;
  const disabled = el => !el || el.disabled || el.getAttribute('aria-disabled') === 'true';
  const text = el => (el?.innerText || '').trim().slice(0,12000);
  const responseSelector = chat ? '[data-message-author-role="assistant"]' :
    'main [data-testid="answer"], [data-testid="answer-text"], main .prose, .prose.text-pretty, .prose.dark\\:prose-invert';
  const already = globalThis.heliumScreenshot;
  const inputFiles = input => {
    const bytes = Uint8Array.from(atob(image.split(',')[1]),c=>c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes],'screenshot.png',{type:'image/png'}));
    if (input) {
      input.files = data.files;
      input.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
      input.dispatchEvent(new Event('change',{bubbles:true}));
    }
    return data;
  };
  const attachment = 'button[data-testid*="remove-file"], [data-testid="attachment"], [aria-label*="remove file" i], [aria-label*="remove attachment" i], [aria-label*="remove image" i], [aria-label*="delete file" i], img[src^="blob:"], img[alt="screenshot.png"], [title="screenshot.png"]';
  if (find('input[type="password"],iframe[src*="challenges.cloudflare.com"],iframe[title*="recaptcha" i]')) return blocked;

  if (phase === 'attach') {
    if (!first || already?.attached || !image?.startsWith('data:image/png;base64,')) return blocked;
    if (google) {
      const file = one('input[type=file][name="encoded_image"], input[type=file][accept*="image"]');
      if (!file) {
        const launch = find('[aria-label="Search by image" i],[title="Search by image" i]');
        if (launch && !already) {
          globalThis.heliumScreenshot = {token};
          launch.click();
        }
        return wait;
      }
      if (file.files.length || file.disabled) return blocked;
      globalThis.heliumScreenshot = {token,attached:true};
      inputFiles(file);
      return {next:question ? 'refine' : 'read'};
    }
    const field = find(chat ? '#prompt-textarea' :
      '#ask-input,[data-lexical-editor="true"][contenteditable="true"],textarea[placeholder*="ask" i],[contenteditable="true"][role="textbox"]');
    if (!field || disabled(field) || field.readOnly ||
        (field.tagName !== 'TEXTAREA' && !field.isContentEditable)) return wait;
    if (normalize(contents(field)) || find(responseSelector) || find(attachment)) {
      return {error:'A draft or conversation is already open. Nothing was replaced.'};
    }
    const composer = field.closest('form') || field.closest('[data-testid="composer"]') || field.parentElement;
    field.focus({preventScroll:true});
    if (document.activeElement !== field || normalize(contents(field)) ||
        !document.execCommand('insertText',false,question)) return {error:'Could not fill the question.'};
    globalThis.heliumScreenshot = {token, attached:true, field, composer};
    const file = one('input[type=file][accept*="image"],input[type=file][multiple]',composer) ||
      one('input[type=file][accept*="image"]');
    if (file && !file.disabled && !file.files.length) inputFiles(file);
    else {
      const paste = new ClipboardEvent('paste',{clipboardData:inputFiles(),bubbles:true,cancelable:true,composed:true});
      field.dispatchEvent(paste);
    }
    return {next:'submit'};
  }

  if (phase === 'submit') {
    if (google || !first || already?.token !== token || !already.attached || already.submitted) return blocked;
    const {field,composer} = already;
    if (!visible(field) || normalize(contents(field)) !== normalize(question)) {
      return {error:'The draft changed. Check the provider tab.'};
    }
    // Never send the question on its own if attachment failed.
    if (!find(attachment) && !composer.innerText.includes('screenshot.png')) return wait;
    if (find('[role=progressbar], [aria-busy=true]',composer)) return wait;
    const selector = chat ? 'button[data-testid="send-button"],button[aria-label="Send prompt" i],button#composer-submit-button' :
      'button[aria-label="Submit" i],button[aria-label="Send" i],button[data-testid="submit-button"],button[aria-label="Submit query" i]';
    const send = find(selector,composer) || find(selector) || find('button[type=submit]',composer);
    if (disabled(send)) return wait;
    if (find(responseSelector)) return blocked;
    already.submitted = true;
    send.click();
    return {next:'read'};
  }

  if (phase === 'refine') {
    if (!google || !results) return wait;
    const field = find('input[placeholder*="Add to your search" i],textarea[placeholder*="Add to your search" i],input[name=q],textarea[name=q]');
    if (!field || field.disabled || field.readOnly) return wait;
    if (normalize(contents(field)) && normalize(contents(field)) !== normalize(question)) {
      return {error:'The image search already contains text. Continue in Google Lens.'};
    }
    const form = field.form;
    if (!form || !allowed.google.includes(new URL(form.action,location.href).origin)) return wait;
    if (already?.refined) return blocked;
    field.focus({preventScroll:true});
    if (!field.value && !document.execCommand('insertText',false,question)) return wait;
    if (normalize(field.value) !== normalize(question)) return blocked;
    globalThis.heliumScreenshot = {token, refined:true, url:location.href};
    form.requestSubmit();
    return {next:'read'};
  }

  if (phase !== 'read') return blocked;
  if (google) {
    if (!results || (question && already?.refined && already.url === location.href)) return wait;
    const overview = find('[data-attrid="wa:/description"],#search .hgKElc,#rso .LGOjhe,[data-attrid="description"]');
    if (overview && text(overview)) return {text:text(overview)};
    const snippets = all('#rso .VwiC3b,#search [data-sncf],#rso [data-content-feature="1"]')
      .filter(visible).map(text).filter(s=>s.length>20);
    const titles = all('#search h3,#rso h3,[role=main] [role=heading][aria-level="3"]')
      .filter(visible).map(text).filter(Boolean);
    const list = [...new Set(snippets.length ? snippets : titles)].slice(0,4);
    return list.length ? {text:list.join('\n\n').slice(0,5000),matches:!snippets.length} : wait;
  }
  if (!results && !(already?.token === token && already.submitted)) return wait;
  const reply = all(responseSelector).filter(visible).at(-1);
  if (!reply) return wait;
  const answer = text(one('.markdown',reply) || reply);
  const streaming = !!find('button[data-testid="stop-button"],button[aria-label*="Stop generating" i],button[aria-label="Stop" i],.result-streaming');
  return answer ? {text:answer,streaming} : wait;
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// Run only in a newly created background tab. Never resend after an
// ambiguous browser error, even if the provider navigated mid-upload.
export async function runShot(browser, shot, id, query, job, post) {
  const service = providers[id];
  const question = query.trim() || (id === 'google' ? '' : 'Explain this screenshot clearly and concisely.');
  const access = accessFor(id);
  if (!await browser.permissions.request(access)) throw new Error('Site access was declined. Nothing was sent.');
  if (job.cancelled) return;
  const source = await browser.tabs.get(shot.id);
  if (source.incognito || !source.active || source.windowId !== shot.windowId) {
    throw new Error('Return to the captured page to ask.');
  }
  await browser.storage.local.set({shotProvider:id});
  if (job.cancelled) return;
  post({status:'Opening ' + service.name + '…'});
  const target = await browser.tabs.create({url:service.url,active:false,windowId:shot.windowId});
  job.tabId = target.id;
  const token = crypto.randomUUID();
  let phase = 'attach', started = Date.now(), previous = '', stable = 0;
  let attempts = 0;
  while (!job.cancelled) {
    const tab = await browser.tabs.get(target.id);
    // Use the actual browser tab state. Chromium can mark an inactive
    // document visible (for example in a split view).
    if (job.viewed || tab.active || tab.incognito || tab.windowId !== shot.windowId || tab.splitViewId >= 0) {
      job.viewed = true;
      throw new Error('The provider tab is in use. Continue there.');
    }
    if (Date.now()-started > (phase === 'read' ? 120000 : 30000)) {
      if (previous) { post({text:previous,done:true,status:'Partial reply. Check the provider tab.'}); return; }
      throw new Error(phase==='submit' ? 'Could not confirm the attachment. Your question was not sent.' :
        'No response yet. Check the provider tab for sign-in or upload issues.');
    }
    if (!tab.url || tab.pendingUrl || tab.status === 'loading' || tab.url === 'about:blank') {
      await pause(400);
      continue;
    }
    if (!service.origins.includes(new URL(tab.url).origin)) throw new Error('Sign in through the provider tab first.');
    const sendImage = phase === 'attach';
    const readOnly = phase === 'read';
    const browserPhase = phase;
    let result;
    try {
      if (job.cancelled || job.viewed) return;
      const [frame] = await browser.scripting.executeScript({target:{tabId:target.id},func:providerStep,
        args:[id,browserPhase,token,question,sendImage ? shot.image : null]});
      result = frame?.result;
      if (!result) throw new Error('No script response.');
    } catch {
      // Lens can unload the document while its file-change or form handler runs.
      if (id==='google' && sendImage) result = {next:question ? 'refine' : 'read'};
      else if (id==='google' && phase==='refine') result = {next:'read'};
      else if (readOnly && ++attempts < 4) result = {wait:true};
      else throw new Error('The provider page changed. Check its tab before trying again.');
    }
    if (job.cancelled) return;
    if (result.error) throw new Error(result.error);
    if (result.next) {
      phase = result.next;
      started = Date.now();
      post({status:phase==='read' ? 'Waiting for an answer…' : 'Attaching screenshot…'});
    } else if (result.text) {
      const changed = previous !== result.text;
      if (changed || result.streaming) stable = Date.now();
      if (changed) {
        previous = result.text;
        post({text:previous,status:'Receiving answer…'});
      } else if (!result.streaming && Date.now()-stable >= 2200) {
        post({text:previous,done:true,status:result.matches ? 'Matching results' : ''});
        return;
      }
    }
    await pause(readOnly ? 700 : 450);
  }
}
