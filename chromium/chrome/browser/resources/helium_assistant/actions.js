// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

// The following functions run into the isolated world of
// one top-level document. Never send the rest of an editor to the panel.
export function readContext(token, selectionOnly) {
  const field = document.activeElement;
  const selection = window.getSelection();
  const input = field?.matches('textarea, input[type="text"], input:not([type]), input[type="search"]');
  const editor = field?.isContentEditable;
  const limit = 16000;
  const clip = (text, selected) => ({
    text: text.slice(0, limit), clipped: text.length > limit, selection: selected
  });
  if (field?.matches('input,textarea') || editor) {
    if ((!input && !editor) || field.closest('[autocomplete*="password"], [autocomplete*="cc-"], [autocomplete*="one-time-code"]')) return null;
    const start = field.selectionStart, end = field.selectionEnd;
    const range = editor && selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
    if (editor && (!range || !field.contains(range.commonAncestorContainer))) return null;
    const selected = input ? field.value.slice(start, end) : range.toString();
    if (!selected.trim()) return null;
    const result = clip(selected, true);
    if (!token || result.clipped || field.readOnly || field.disabled) return result;

    // Retain an undoable edit target only in the source document. Reject a
    // stale draft even if another field now contains the same passage.
    const before = input ? field.value : field.textContent;
    globalThis.heliumEdit = {
      token,
      replace(value) {
        function valid() {
          if (!field.isConnected || field.readOnly || field.disabled ||
              !field.checkVisibility({visibilityProperty:true, opacityProperty:true})) return false;
          if (input) return field.matches('textarea, input[type="text"], input:not([type]), input[type="search"]') &&
            field.value === before && (field.maxLength < 0 || before.length - selected.length + value.length <= field.maxLength) &&
            (field.tagName === 'TEXTAREA' || !/[\r\n]/.test(value));
          return field.isContentEditable && field.textContent === before &&
            field.contains(range.commonAncestorContainer) && range.toString() === selected;
        }
        if (!valid()) return false;
        field.focus();
        if (document.activeElement !== field || !valid()) return false;
        if (input) field.setSelectionRange(start, end);
        else {
          selection.removeAllRanges();
          selection.addRange(range);
        }
        return document.activeElement === field && valid() && document.execCommand('insertText', false, value);
      }
    };
    setTimeout(() => {
      if (globalThis.heliumEdit?.token === token) delete globalThis.heliumEdit;
    }, 600000);
    result.edit = true;
    return result;
  }
  const selected = selection?.toString().trim();
  if (selected) return clip(selected, true);
  if (selectionOnly) return null;
  const root = document.querySelector('article, [role="main"], main') || document.body;
  if (!root) return null;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = '';
  while (text.length <= limit && walk.nextNode()) {
    const parent = walk.currentNode.parentElement;
    if (!parent || parent.closest('script,style,noscript,form,textarea,input,select,button,[hidden],[aria-hidden="true"],[contenteditable],nav,aside,footer') ||
        !parent.checkVisibility({visibilityProperty:true, opacityProperty:true})) continue;
    const part = walk.currentNode.textContent.trim();
    if (part) text += part + ' ';
  }
  return clip(text.trim(), false);
}

export function replaceSelection(token, value) {
  const edit = globalThis.heliumEdit;
  if (!value.trim() || edit?.token !== token) return false;
  delete globalThis.heliumEdit;
  return edit.replace(value);
}

export function selectedReply(pageCode = '') {
  if (location.origin !== 'https://chatgpt.com') return '';
  // Only on Review steps, inspect the latest response's code block for
  // this guide's code. No full conversation or unrelated reply is returned.
  if (pageCode && /^[a-f0-9]{8}$/.test(pageCode)) {
    const replies = document.querySelectorAll('[data-message-author-role="assistant"]');
    const block = replies[replies.length - 1]?.querySelector('pre code');
    const payload = block?.textContent || '';
    if (payload.length <= 12000 && payload.includes(pageCode)) return payload;
  }
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return '';
  const node = selection.getRangeAt(0).commonAncestorContainer;
  const el = node.nodeType === 1 ? node : node.parentElement;
  if (!el?.closest('[data-message-author-role="assistant"]')) return '';
  return selection.toString().trim();
}

// This runs once per user request in the paired ChatGPT tab. Only fill an
// empty, visible web composer. Never click Send, type into login fields,
// extract a conversation, or talk to a private ChatGPT endpoint.
export async function fillComposer(path, text, image) {
  const allowed = () => location.origin === 'https://chatgpt.com' &&
    location.pathname === path && /^\/(?:c\/[\w-]+\/?)?$/.test(path) &&
    document.visibilityState === 'visible';
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  for (let i = 0; i < 60; i++) {
    if (!allowed()) return 'away';
    const field = document.querySelector('#prompt-textarea') ||
      document.querySelector('#mobile-composer-prompt,textarea[aria-label="Chat with ChatGPT" i],textarea[placeholder="Ask ChatGPT" i]');
    if (!field || !field.checkVisibility({visibilityProperty:true, opacityProperty:true}) ||
        (!field.isContentEditable && field.tagName !== 'TEXTAREA')) {
      await wait(125);
      continue;
    }
    const textarea = field.tagName === 'TEXTAREA';
    const content = () => textarea ? field.value : field.innerText;
    if (field.readOnly || field.disabled || field.getAttribute('aria-disabled') === 'true') return 'unavailable';
    if (content().trim() || field.closest('form')?.querySelector('[data-testid="remove-file-button"],[data-testid="stop-button"]')) return 'occupied';
    field.focus();
    if (!allowed() || document.activeElement !== field || content().trim()) return 'occupied';
    if (!document.execCommand('insertText', false, text)) return 'unavailable';
    await wait(100);
    const normalize = s => s.replace(/\s+/gu, ' ').trim();
    if (!allowed() || !field.isConnected || normalize(content()) !== normalize(text)) return 'check';
    if (!image) return 'draft';
    const bytes = Uint8Array.from(atob(image.split(',')[1]), ch => ch.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'selection.png', {type:'image/png'}));
    const paste = new ClipboardEvent('paste', {clipboardData:data, bubbles:true, cancelable:true, composed:true});
    field.dispatchEvent(paste);
    return paste.defaultPrevented ? 'image' : 'manual-image';
  }
  return 'unavailable';
}

// Injected once into the active top-level document after "Guide this page".
// The model sees labels and opaque IDs. DOM references and URLs stay here
// and in the review panel. Never expose field values or accept CSS selectors.
export function listControls(token) {
  if (!/^https?:$/.test(location.protocol)) return null;
  const url = location.href;
  const controls = new Map();
  const normalize = s => s?.replace(/\s+/gu, ' ').trim().slice(0, 100) || '';
  function describe(el) {
    if (!el.isConnected || !el.checkVisibility({visibilityProperty:true, opacityProperty:true}) ||
        el.closest('[inert],[aria-hidden=true],[aria-disabled=true],[hidden],[contenteditable]') ||
        el.matches(':disabled') || !el.getClientRects().length) return null;
    const label = normalize(el.getAttribute('aria-label') || el.labels?.[0]?.innerText ||
      el.getAttribute('placeholder') || el.getAttribute('title') ||
      (el.matches('a,summary,button') ? el.innerText : ''));
    if (!label || /[\u202a-\u202e\u2066-\u2069]/u.test(label)) return null;
    if (el.matches('a[href]')) {
      if (el.hasAttribute('download') || el.hasAttribute('ping')) return null;
      let link;
      try { link = new URL(el.href); } catch { return null; }
      if (!/^https?:$/.test(link.protocol) || link.username || link.password ||
          link.href.length > 2048 || /(?:logout|signout|delete|remove|unsubscribe|checkout|confirm|purchase|authorize|token=)/i.test(link.href)) return null;
      return {action:'open', label, href:link.href};
    }
    if (el.matches('details:not([open]) > summary,button[type=button][aria-expanded=false]')) {
      if (el.closest('form') || /buy|purchase|confirm|subscribe|delete|send|submit|order|pay\b|sign in/i.test(label)) return null;
      return {action:'expand', label};
    }
    if (!el.matches('input[type=text],input[type=search],input:not([type]),textarea') ||
        el.readOnly || el.value !== '' || el.hasAttribute('list') ||
        !/^(?:on|off|)$/i.test(el.autocomplete) ||
        el.form?.querySelector('input[type=password],input[autocomplete^="cc-"]') ||
        /password|passcode|secret|credit|debit|card|cvv|cvc|otp|ssn|auth|pin\b|token|social security|verification|routing|account|username|payment|email|login|phone|address/i.test(
          [label, el.name, el.id, el.placeholder].join(' '))) return null;
    return {action:'fill', label};
  }
  const items = [];
  const candidates = document.querySelectorAll('a[href],input,textarea,details > summary,button[aria-expanded]');
  const counts = {open:32, expand:12, fill:12};
  for (const el of Array.from(candidates).slice(0, 1500)) {
    const item = describe(el);
    if (!item || counts[item.action] <= 0) continue;
    counts[item.action]--;
    const id = items.length + 1;
    controls.set(id, {el, item});
    items.push({id, ...item});
  }
  const expires = Date.now() + 10 * 60 * 1000;
  globalThis.heliumGuide = {token, run(step, expected) {
    if (Date.now() > expires || location.href !== url || document.visibilityState !== 'visible') return false;
    if (step.action === 'scroll') {
      window.scrollBy({top:Math.round(innerHeight * (step.direction === 'up' ? -0.8 : 0.8)), behavior:'smooth'});
      return true;
    }
    if (step.action === 'find') return window.find(step.text, false, false, true, false, false, false);
    const record = controls.get(step.id);
    if (!record || step.action !== record.item.action) return false;
    const {el, item} = record;
    const valid = () => {
      const now = describe(el);
      return now && now.action === item.action && now.label === item.label && now.href === item.href &&
        item.label === expected.label && item.href === expected.href;
    };
    if (!valid()) return false;
    if (step.action === 'open') return true; // The panel opens the reviewed URL itself.
    el.scrollIntoView({block:'center'});
    if (!valid()) return false;
    if (step.action === 'expand') {
      el.click();
      return true;
    }
    if (step.action !== 'fill' || (el.maxLength >= 0 && step.text.length > el.maxLength) ||
        (el.tagName !== 'TEXTAREA' && /[\r\n]/.test(step.text))) return false;
    el.focus();
    if (!valid() || document.activeElement !== el) return false;
    return document.execCommand('insertText', false, step.text);
  }};
  setTimeout(() => {
    if (globalThis.heliumGuide?.token === token) delete globalThis.heliumGuide;
  }, 600000);
  return items;
}

export function runControl(token, step, expected) {
  const guide = globalThis.heliumGuide;
  return guide?.token === token && guide.run(step, expected);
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
  // Check error pages before matching the path. An upload can fail on a
  // different first-party endpoint, before the results page even exists.
  const title = document.title || '';
  const prefix = document.body?.innerText?.slice(0,650) || '';
  if (google && (/(\b400\b.*(error|bad request)|error\s*400)/i.test(title) ||
      /malformed or illegal request|400\.\s*that.s an error/i.test(prefix))) {
    return {error:'Google rejected the image search (400). Retry with a smaller crop or choose another service.'};
  }
  if (/^(?:error\s*)?(?:403|429|50[0234])\b|too many requests|service unavailable/i.test(title)) {
    return {error:'The service is unavailable or rate limited. Wait before trying again.'};
  }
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
  const responseSelector = chat ? '[data-message-author-role="assistant"],[data-turn="assistant"]' :
    'main [data-testid="answer"], [data-testid="answer-text"], main .prose, .prose.text-pretty, .prose.dark\\:prose-invert';
  const already = globalThis.heliumScreenshot;
  const inputFiles = input => {
    const bytes = Uint8Array.from(atob(image.split(',')[1]),c=>c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes],'screenshot.png',{type:'image/png'}));
    if (input) {
      input.files = data.files;
      input.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
      input.dispatchEvent(new Event('change',{bubbles:true,composed:true}));
    }
    return data;
  };
  const attachment = [
    '[data-testid*="remove-file"]','[data-testid="attachment"]','[data-testid="file-thumbnail"]',
    '[aria-label*="remove file" i]', '[aria-label*="remove attachment" i]',
    '[aria-label*="remove image" i]', '[aria-label*="remove photo" i]',
    '[aria-label*="remove screenshot.png" i]', '[aria-label*="delete file" i]',
    'img[src^="blob:"]','img[alt="Uploaded image" i]','img[alt="screenshot.png"]','[title="screenshot.png"]'
  ].join(',');
  const editor = () => find(chat ? '#prompt-textarea, #mobile-composer-prompt, textarea[aria-label="Chat with ChatGPT" i], textarea[placeholder="Ask ChatGPT" i], [contenteditable=true][aria-label="Chat with ChatGPT" i]' :
    '#ask-input,[data-lexical-editor=true][contenteditable=true],textarea[placeholder*="ask" i],[contenteditable=true][role=textbox]');
  const controls = field => {
    const form = field.closest('form,[data-testid="composer"]');
    if (form) return form;
    // The Lexical editor and the submit button can be in sibling wrappers.
    let root = field.parentElement;
    for (let i=0; i<6 && root && root !== document.body; i++,root=root.parentElement) {
      if (one('button,[role=button]',root)) return root;
    }
    return field.parentElement;
  };
  const picker = root => {
    const files = all('input[type=file]',root).filter(el => !el.hasAttribute('capture') &&
      !/camera/i.test(el.id) && !el.disabled && (!el.accept ||
        el.accept.split(',').some(t=>/^(image\/(\*|png)|\.png|\*\/\*)$/i.test(t.trim()))));
    return files.find(el=>/photos|upload-files/i.test(el.id)) ||
      files.find(el=>el.accept) || files.find(el=>el.multiple);
  };
  const hasImage = root => !!find(attachment,root) || root.innerText?.includes('screenshot.png');
  const isBusy = root => !!find('[role=progressbar],[aria-busy=true],[data-uploading=true],[aria-label*="uploading" i]',root);
  const loggedOut = {error:'Sign in to '+(chat?'ChatGPT':'Perplexity')+' in Helium to attach images. Then try again.'};
  if (!google) {
    const notice = text(find('[role=dialog],[role=alert],[data-testid*="toast"]'));
    const needsLogin = /(?:log in|sign in|sign up|create (?:an? )?account).{0,100}(?:upload|attach|add files|share images)|(?:upload|attach).{0,80}(?:log in|sign in|sign up)/i;
    if (needsLogin.test(normalize(notice)) || (first && needsLogin.test(normalize(prefix)))) {
      return loggedOut;
    }
    if (/upload failed|unable to upload|file too large|upload limit|unsupported file|file uploads? (?:are )?unavailable/i.test(notice)) {
      return {error:'The service rejected the attachment. Check your upload access or try a smaller crop.'};
    }
  }
  if (find('input[type="password"],iframe[src*="challenges.cloudflare.com"],iframe[title*="recaptcha" i]')) return blocked;

  // Probe without the crop or query until the actual composer has mounted.
  if (phase === 'ready' || phase === 'attach') {
    if (!first || already?.attached) return blocked;
    if (document.readyState === 'loading') return wait;
    if (google) {
      // Let Lens initialise its upload form and session before setting a file.
      const launch = find('[aria-label="Search by image" i],[title="Search by image" i]');
      if (launch && !already) {
        globalThis.heliumScreenshot = {token};
        launch.click();
        return wait;
      }
      const file = one('[role=dialog] input[type=file][name="encoded_image"]') ||
        one('input[type=file][name="encoded_image"]') ||
        one('[role=dialog] input[type=file][accept*="image"]');
      if (!file) return wait;
      if (file.files.length || file.disabled) return blocked;
      if (phase === 'ready') return {next:'attach'};
      if (!image?.startsWith('data:image/png;base64,')) return blocked;
      globalThis.heliumScreenshot = {token,attached:true};
      inputFiles(file);
      return {next:question ? 'refine' : 'read'};
    }
    const field = editor();
    if (!field || disabled(field) || field.readOnly ||
        (field.tagName !== 'TEXTAREA' && !field.isContentEditable)) return wait;
    const composer = controls(field);
    if (one('[aria-label*="add files" i][aria-label*="log in" i], [aria-label*="attach" i][aria-label*="sign in" i]',composer)) return loggedOut;
    const file = picker(composer) || picker(document);
    if (!file && find('a[href*="/auth/login"],[data-testid="login-button"],button[aria-label="Sign in" i]')) return loggedOut;
    if (normalize(contents(field)) || find(responseSelector) || hasImage(composer) || file?.files.length) {
      return {error:'A draft or conversation is already open. Nothing was replaced.'};
    }
    if (phase === 'ready') return {next:'attach'};
    if (!image?.startsWith('data:image/png;base64,') || !question) return blocked;
    field.focus({preventScroll:true});
    if (document.activeElement !== field || normalize(contents(field))) {
      return {error:'Could not focus the question box. Check the provider tab.'};
    }
    // Use the native setter so controlled textareas receive a real value change.
    if (field.tagName === 'TEXTAREA') {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,question);
      field.dispatchEvent(new InputEvent('input',{bubbles:true,composed:true,inputType:'insertText',data:question}));
    } else {
      document.execCommand('insertText',false,question);
    }
    if (normalize(contents(field)) !== normalize(question)) return {error:'Could not fill the question. No image was attached.'};
    globalThis.heliumScreenshot = {token, attached:true, field, composer};
    if (file?.isConnected) inputFiles(file);
    else {
      const paste = new ClipboardEvent('paste',{clipboardData:inputFiles(),bubbles:true,cancelable:true,composed:true});
      field.dispatchEvent(paste);
    }
    return {next:'submit'};
  }

  if (phase === 'submit') {
    if (google || !first || already?.token !== token || !already.attached || already.submitted) return blocked;
    const field = editor();
    if (!field || normalize(contents(field)) !== normalize(question)) {
      if (find('a[href*="/auth/login"],[data-testid="login-button"],button[aria-label="Sign in" i]')) return loggedOut;
      return {error:'The service cleared or changed the draft before sending. Check your sign-in and retry.'};
    }
    const composer = controls(field);
    if (composer !== already.composer && field !== already.field) return blocked;
    const alert = text(find('[role=alert]'));
    if (/sign in|log in/i.test(alert)) return loggedOut;
    if (/upload failed|failed to upload|file too large|upload limit|unsupported file/i.test(alert)) {
      return {error:'The service rejected the image. Check the provider tab. Nothing was submitted.'};
    }
    // A blob avatar or a file on another form cannot authorize a send.
    if (!hasImage(composer) || isBusy(composer)) return wait;
    const selector = chat ? 'button[data-testid="send-button"],button[aria-label="Send prompt" i],button[aria-label="Send message" i],button[aria-label="Send" i],button#composer-submit-button' :
      'button[aria-label="Submit" i],button[aria-label="Send" i],button[data-testid="submit-button"],button[aria-label="Submit query" i],button[aria-label="Submit question" i],button[aria-label="Send message" i]';
    const send = find(selector,composer) || find('button[type=submit]',composer);
    if (disabled(send) || /voice|dicta|record|stop/i.test(send.getAttribute('aria-label')||'')) return wait;
    if (find(responseSelector)) return blocked;
    already.submitted = true;
    send.click();
    return {next:'read'};
  }

  if (phase === 'refine') {
    if (!google || !results) return wait;
    const refinement = find('input[placeholder*="Add to your search" i],textarea[placeholder*="Add to your search" i],input[aria-label*="Add to your search" i],textarea[aria-label*="Add to your search" i]');
    const field = refinement || find('input[name=q],textarea[name=q]');
    if (!field || field.disabled || field.readOnly) return wait;
    if (normalize(contents(field)) && normalize(contents(field)) !== normalize(question)) {
      return {error:'The image search already contains text. Continue in Google Lens.'};
    }
    const form = field.form;
    if (!form || !allowed.google.includes(new URL(form.action,location.href).origin)) return wait;
    // Never degrade an image query into a plain text-only Google search.
    if (!refinement && !one('input[name=vsrid],input[name=vsint],input[name=lns_surface],input[name=gsessionid]',form)) return wait;
    if (already?.refined) return blocked;
    field.focus({preventScroll:true});
    if (!field.value && !document.execCommand('insertText',false,question)) return wait;
    if (normalize(field.value) !== normalize(question)) return blocked;
    globalThis.heliumScreenshot = {token, refined:true, url:location.href};
    const submit = find('button[type=submit],input[type=submit],button[aria-label="Search" i]',form);
    if (submit && !disabled(submit)) submit.click();
    else form.requestSubmit();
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
  if (!reply) {
    if (already?.submitted && !results) {
      const field = editor();
      if (field && normalize(contents(field)) === normalize(question) && !find('button[data-testid="stop-button"],button[aria-label*="Stop generating" i]')) {
        return {draft:true};
      }
    }
    return wait;
  }
  const answer = text(one('.markdown',reply) || reply);
  const streaming = !!find('button[data-testid="stop-button"],button[aria-label*="Stop generating" i],button[aria-label="Stop" i],.result-streaming');
  return answer ? {text:answer,streaming} : wait;
}


// RenderFrameHost returns synchronous values. Start once, then poll the
// same isolated document for the result without sending the draft again.
export function startDraft(token, path, text, image) {
  const pending = globalThis.heliumDraft = {token, result:'pending'};
  fillComposer(path, text, image).then(result => pending.result = result,
    () => pending.result = 'unavailable');
  return 'pending';
}
export function draftStatus(token) {
  const state = globalThis.heliumDraft;
  if (state?.token !== token) return 'unavailable';
  if (state.result !== 'pending') delete globalThis.heliumDraft;
  return state.result;
}
