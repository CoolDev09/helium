// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

import {
  api, grants, chat, chatAccess, signIn, apps, withApps, effects, pixels, requestBody,
  answerText, handoff, promptText, openBeside
} from './core.js';
import {readContext, replaceSelection, selectedReply, chatPath, transfer} from './bridge.js';
import {listControls, runControl, describeControls, guidePrompt, parsePlan} from './guide.js';
import {$, guard, icon, status, store} from './ui.js';

const question = $('question');
const excerpt = $('excerpt');
const browser = globalThis.chrome?.runtime?.id ? chrome : null;
const here = browser ? (await browser.windows.getCurrent()).id : -1;
let key = '', image = '', history = [], request = null, busy = false, epoch = 0;
let sourceTab = null;
let partner = null, thread = null, editTarget = null, collapsed = false, fallback = false;
let sharing = {autoPage:true, drafts:true, ...(await store.get('sharing')).sharing};
let granted = browser && await browser.permissions.contains(chatAccess);
let reading = 0;
let guide = null;
let chosen = [], autoAttached = false;
const defaultImage = 'What is in this image? Explain the important details.';
const starters = {
  write: 'Help me write a clear, natural draft about ',
  study: 'Quiz me one question at a time on ',
  research: 'Research the following topic and cite primary sources where possible: '
};

function render() {
  const choice = handoff(question.value.trim(), guide?.labels || excerpt.value || chosen.length, image);
  const draft = !key && sharing.drafts && !fallback;
  $('mode').querySelector('span').textContent = key ? 'GPT-5 mini' : 'ChatGPT';
  $('empty').hidden = history.length > 0;
  $('attachment').hidden = !(image || excerpt.value || $('sourceLabel').textContent);
  $('preview').hidden = !image;
  $('login').hidden = !!key;
  $('sources').hidden = !!key || !!guide;
  $('appTags').replaceChildren();
  for (const app of apps.filter(item => chosen.includes(item.slug))) {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.disabled = busy;
    remove.setAttribute('aria-label','Remove ' + app.name);
    remove.append(app.name, icon('x'));
    remove.onclick = () => { chosen = chosen.filter(slug => slug !== app.slug); render(); };
    $('appTags').append(remove);
  }
  $('follow').hidden = !partner && !editTarget;
  $('review').hidden = !editTarget;
  $('guideBar').hidden = !guide;
  $('guide').hidden = !!key || $('tasks').hidden || !!guide;
  $('guide').disabled = $('plan').disabled = $('endGuide').disabled = busy;
  excerpt.readOnly = busy || !!guide;
  $('back').hidden = $('resume').hidden = !partner;
  $('copyDraft').hidden = !draft && !fallback;
  $('copyDraft').textContent = image ? 'Copy image' : 'Copy draft instead';
  $('copyDraft').hidden ||= !image && !excerpt.value && !question.value.trim();
  $('copyQuestion').hidden = !!key || !image || !question.value.trim() || draft;
  $('copyQuestion').disabled = busy;
  excerpt.hidden = !!image || collapsed;
  $('expand').setAttribute('aria-expanded', String(!excerpt.hidden));
  $('expand').title = collapsed ? 'Preview what ChatGPT will receive' : 'Collapse preview';
  question.placeholder = guide ? 'What should Helium do on this page?' : partner ? 'Ask a follow-up' : excerpt.value ? 'Ask about this text' : 'Ask ChatGPT anything';
  $('submit').disabled = busy && !request;
  $('submit').querySelector('span').textContent = request ? 'Stop' :
    key ? 'Send' : draft ? (partner ? 'Continue chat' : 'Open draft') : choice.copy ? 'Copy & open' : 'Ask ChatGPT';
  $('submit').querySelector('svg').toggleAttribute('hidden', !!request);
  $('notice').textContent = key
    ? 'Sends to OpenAI with your API key. Includes up to four prior exchanges.'
    : draft ? (granted ? (image || excerpt.value || guide ? 'Shares the attachment with ChatGPT when you open the draft.' :
      'Opens your draft in ChatGPT for review before sending.') :
      'Allow access to chatgpt.com to fill the draft. You send it there.')
    : image ? 'Paste the image in ChatGPT first. Then copy and paste your question.'
    : choice.copy ? 'Copies the prompt and excerpt. Paste in ChatGPT to send.'
    : 'Opens ChatGPT beside this tab. Typed questions appear in the URL.';
  for (const el of document.querySelectorAll('#tasks button, #capture, #ask .icon, #mode, #settings, #detach, #login, #copyDraft, #follow button')) el.disabled = busy;
  question.readOnly = busy;
}
function detach(keepEdit = false) {
  reading++;
  autoAttached = false;
  if (!keepEdit) {
    editTarget = guide = null;
    $('steps').close();
    $('json').value = $('detail').textContent = '';
  }
  collapsed = fallback = false;
  image = '';
  $('preview').removeAttribute('src');
  excerpt.value = '';
  $('sourceLabel').textContent = '';
  render();
}
function clear() {
  epoch++;
  chosen = [];
  $('appPicker').close();
  partner = thread = null;
  $('edit').close();
  $('replacement').value = $('original').value = '';
  request?.abort();
  request = null;
  busy = false;
  history = [];
  $('messages').replaceChildren();
  question.value = '';
  status();
  detach();
}
$('expand').onclick = () => {
  if (image) return;
  collapsed = !collapsed;
  render();
  if (!collapsed) excerpt.focus();
};
$('copyDraft').onclick = guard(async () => {
  if (image) {
    await navigator.clipboard.write([new ClipboardItem({'image/png':png(image)})]);
    fallback = true;
    render();
    status('Image copied. Paste in ChatGPT, then copy your question.');
  } else {
    await navigator.clipboard.writeText(webPrompt(question.value));
    status('Draft copied. Paste it into ChatGPT.');
  }
});
$('copyQuestion').onclick = guard(async () => {
  await navigator.clipboard.writeText(withApps(question.value.trim(), chosen));
  status('Question copied. Paste it alongside the image.');
});
$('reset').onclick = guard(async () => {
  if (partner) await browser.tabs.update(sourceTab, {active:true});
  clear();
  setPageTools(!!(await active()).url?.match(/^https?:/));
  question.focus();
});
$('detach').onclick = () => { detach(); status(); question.focus(); };
question.oninput = render;
excerpt.oninput = render;
question.onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!busy) $('ask').requestSubmit();
  }
};

function attachText(text, label, clipped = false, compact = false) {
  detach();
  excerpt.value = text.slice(0, 16000);
  collapsed = compact;
  $('sourceLabel').textContent = label + ((clipped || text.length > 16000) ? ' · excerpt' : '');
  if (!compact && (clipped || text.length > 16000)) status('Only the first 16,000 characters are attached. You can edit them below.');
  render();
}
async function active(needAccess = false) {
  if (!browser) throw new Error('Open the panel from Helium’s toolbar.');
  const [tab] = await browser.tabs.query({windowId: here, active: true});
  if (!tab || tab.incognito || (needAccess && !/^https?:\/\//i.test(tab.url || ''))) {
    throw new Error('On a regular web page, click the Assistant icon or press Alt + Shift + A to allow access.');
  }
  return tab;
}
async function verify(tab) {
  const now = await active(true);
  if (now.id !== tab.id || now.url !== tab.url || now.pendingUrl) throw new Error('The page changed. Try again.');
}

async function attachPage(task, automatic = false, job = null) {
  const version = epoch, read = ++reading;
  const tab = await active(true);
  if (version !== epoch || read !== reading || tab.pendingUrl) return;
  if (automatic && (chosen.length || new URL(tab.url).origin === new URL(chat).origin || !sharing.autoPage)) return;
  sourceTab = tab.id;
  const token = crypto.randomUUID();
  const selectionOnly = !!job?.selection || task === 'rewrite';
  const [frame] = await browser.scripting.executeScript({
    target:{tabId:tab.id}, func:readContext, args:[token, selectionOnly]
  });
  await verify(tab);
  if (version !== epoch || read !== reading || busy) return;
  const context = frame?.result;
  if (job?.selection && (!context?.text || context.text.trim() !== job.selection.trim())) {
    // Selection from a subframe or an unsupported editor. Never substitute
    // unrelated text from the top-level page, or write to another editor.
    attachText(job.selection, 'Selected text', job.clipped);
  } else if (context?.text) {
    const label = context.selection ? 'Selected text' : new URL(tab.url).hostname;
    attachText(context.text, label + ' · ' + context.text.length.toLocaleString() + ' chars',
      context.clipped, automatic && !context.selection);
    autoAttached = automatic;
    if (context.edit && frame.documentId && !job?.clipped) {
      editTarget = {tabId:tab.id, url:tab.url, documentId:frame.documentId, token, original:context.text};
      $('replacement').value = '';
    }
  } else if (automatic) return;
  else throw new Error(task === 'rewrite' ? 'Highlight the passage you want to rewrite first.' :
    'No readable text. Select a passage or a screen area instead.');
  if (effects[task]) question.value = effects[task][1];
  if (!automatic) question.focus();
  render();
}

$('review').onclick = () => {
  if (!editTarget) return;
  $('editError').textContent = '';
  $('original').value = editTarget.original;
  $('useReply').hidden = !partner || !granted;
  $('edit').showModal();
  $('replacement').focus();
};
$('useReply').onclick = async () => {
  const target = partner;
  try {
    const tab = await browser.tabs.get(target);
    if (!chatPath(tab, here)) throw new Error();
    const [frame] = await browser.scripting.executeScript({target:{tabId:target}, func:selectedReply});
    if (!frame?.result || partner !== target) throw new Error();
    $('replacement').value = frame.result;
    $('editError').textContent = '';
  } catch {
    $('editError').textContent = 'Highlight the revised passage in ChatGPT first, or paste it above.';
  }
};
$('replace').onclick = async () => {
  const target = editTarget, value = $('replacement').value;
  if (!value.trim()) { $('replacement').focus(); return; }
  $('replace').disabled = true;
  try {
    const tab = await browser.tabs.get(target.tabId);
    if (tab.windowId !== here || tab.pendingUrl || tab.url !== target.url) throw new Error();
    await browser.tabs.update(target.tabId, {active:true});
    await verify(tab);
    if (target !== editTarget) return;
    const [frame] = await browser.scripting.executeScript({
      target:{tabId:tab.id, documentIds:[target.documentId]}, func:replaceSelection, args:[target.token, value]
    });
    if (!frame?.result) throw new Error();
    $('edit').close();
    $('replacement').value = $('original').value = '';
    detach();
    status('Selection replaced. Use Ctrl+Z in the editor to undo.');
  } catch {
    $('editError').textContent = 'Could not replace this selection. Copy your draft and reselect the text in the original editor.';
  } finally { $('replace').disabled = false; }
};

// Use the top layer so sticky headers and embedded frames cannot obscure the picker.
function selectArea() {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    const box = document.createElement('div');
    const hint = document.createElement('div');
    dialog.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;padding:0;margin:0;border:0;background:transparent;cursor:crosshair;touch-action:none;user-select:none;overflow:hidden;color-scheme:light;';
    box.style.cssText = 'position:absolute;display:none;pointer-events:none;outline:2px solid #9ae5d2;box-shadow:0 0 0 100vmax #11171677;border-radius:4px;';
    hint.style.cssText = 'position:absolute;left:50%;top:22px;translate:-50%;padding:10px 18px;font:14px system-ui;border-radius:30px;background:#1b1e1d;color:#fff;pointer-events:none;';
    hint.textContent = 'Drag to select  ·  Esc to cancel';
    dialog.append(box, hint);
    document.documentElement.append(dialog);
    let start, timer, done = false;
    const rect = e => ({x: Math.min(e.clientX, start[0]), y: Math.min(e.clientY, start[1]),
      w: Math.abs(e.clientX - start[0]), h: Math.abs(e.clientY - start[1]), vw: innerWidth, vh: innerHeight});
    const finish = value => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('resize', cancel);
      dialog.remove();
      if (value) requestAnimationFrame(() => requestAnimationFrame(() => resolve(value)));
      else resolve(null);
    };
    function cancel() { finish(null); }
    dialog.oncancel = cancel;
    dialog.onpointercancel = cancel;
    dialog.onpointerdown = e => {
      if (!e.isTrusted || !e.isPrimary) return;
      if (e.button !== 0) return cancel();
      start = [e.clientX, e.clientY];
      dialog.setPointerCapture(e.pointerId);
      hint.hidden = true;
    };
    dialog.onpointermove = e => {
      if (!e.isTrusted || !e.isPrimary || !start) return;
      const r = rect(e);
      Object.assign(box.style, {display: 'block', left: r.x + 'px', top: r.y + 'px',
        width: r.w + 'px', height: r.h + 'px'});
    };
    dialog.onpointerup = e => { if (e.isTrusted && e.isPrimary && start) finish(rect(e)); };
    timer = setTimeout(cancel, 45000);
    dialog.showModal();
    window.addEventListener('blur', cancel, {once:true});
    window.addEventListener('resize', cancel, {once:true});
  });
}

async function prepareImage(blob, region, version) {
  const bitmap = await createImageBitmap(blob);
  try {
    const area = region ? pixels(region, bitmap.width, bitmap.height) : [0,0,bitmap.width,bitmap.height];
    if (!area) throw new Error('Select a larger area.');
    const ratio = Math.min(1, 1600 / Math.max(area[2], area[3]));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(area[2] * ratio));
    canvas.height = Math.max(1, Math.round(area[3] * ratio));
    canvas.getContext('2d').drawImage(bitmap, ...area, 0, 0, canvas.width, canvas.height);
    if (version !== epoch) return;
    detach();
    image = canvas.toDataURL('image/png');
    $('preview').src = image;
    $('sourceLabel').textContent = region ? 'Screen selection' : 'Image';
    if (!question.value.trim()) question.value = defaultImage;
    status();
    render();
    question.focus();
  } finally {
    bitmap.close();
  }
}

async function capture() {
  const version = epoch;
  const tab = await active(true);
  if (version !== epoch) return;
  status('Drag over the page. Press Esc to cancel.');
  const [result] = await browser.scripting.executeScript({target: {tabId: tab.id}, func: selectArea});
  const region = result?.result;
  if (!region || region.w < 4 || region.h < 4 || version !== epoch) { status(); return; }
  await verify(tab);
  const url = await browser.tabs.captureVisibleTab(here, {format: 'png'});
  await verify(tab);
  // Decode locally without fetching the data URL or writing the screenshot to storage.
  await prepareImage(png(url), region, version);
}
function png(uri) {
  const base64 = uri.split(',')[1];
  const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(base64) :
    Uint8Array.from(atob(base64), ch => ch.charCodeAt(0));
  return new Blob([bytes], {type:'image/png'});
}

const icons = ['lines','book','check','spark','write','translate'];
Object.entries(effects).forEach(([id,[name]], i) => {
  const button = document.createElement('button');
  button.append(icon(icons[i]), name);
  button.onclick = guard(() => attachPage(id));
  $('tasks').append(button);
});
$('attachPage').onclick = guard(() => attachPage());
$('capture').onclick = $('region').onclick = guard(capture);
$('upload').onclick = () => $('file').click();
const addImage = guard(async file => {
  if (busy || !file) return;
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 20000000) {
    throw new Error('Choose a PNG, JPEG or WebP up to 20 MB.');
  }
  await prepareImage(file, null, epoch);
});
$('file').onchange = () => {
  const file = $('file').files[0];
  $('file').value = '';
  return addImage(file);
};
// Only accept user-initiated pastes or drops into the composer.
$('dock').addEventListener('paste', event => {
  const file = event.clipboardData?.files[0];
  if (!file || !event.isTrusted) return;
  event.preventDefault();
  addImage(file);
});
document.addEventListener('dragover', event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  $('dock').classList.toggle('target', $('dock').contains(event.target));
});
document.addEventListener('dragleave', event => {
  if (!event.relatedTarget) $('dock').classList.remove('target');
});
document.addEventListener('drop', event => {
  $('dock').classList.remove('target');
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  if (event.isTrusted && $('dock').contains(event.target)) addImage(event.dataTransfer.files[0]);
});

function bubble(role, value) {
  const el = document.createElement('article');
  el.className = role;
  el.textContent = value;
  if (role === 'assistant') {
    const copy = document.createElement('button');
    copy.className = 'quiet';
    copy.textContent = 'Copy';
    copy.onclick = guard(async () => { await navigator.clipboard.writeText(value); copy.textContent = 'Copied'; });
    el.append(copy);
  }
  $('messages').append(el);
  el.scrollIntoView({block:'end'});
}
async function inlineReply(text, version) {
  request = new AbortController();
  render();
  const body = requestBody(history, text, excerpt.value, image);
  const timeout = AbortSignal.timeout(90000);
  status('Thinking…');
  const response = await fetch(api, {
    method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
    headers: {'Content-Type':'application/json', Authorization:'Bearer ' + key},
    body: JSON.stringify(body), signal: AbortSignal.any([request.signal, timeout])
  });
  if (!response.ok) {
    throw new Error(({401:'Check your API key in settings.', 429:'Check your OpenAI API quota or retry later.'})[response.status] ||
      'OpenAI could not answer (' + response.status + '). Your draft is still here.');
  }
  const answer = answerText(await response.json());
  if (version !== epoch) return;
  if (!answer) throw new Error('No answer returned. Try a shorter question.');
  history.push(body.input.at(-1), {role:'assistant', content:answer});
  history = history.slice(-8);
  status();
  bubble('user', text + (image ? ' · Image' : excerpt.value ? ' · Excerpt' : ''));
  question.value = '';
  if (editTarget) $('replacement').value = answer;
  detach(true);
  bubble('assistant', answer);
}

function webPrompt(text) {
  return guide ? guidePrompt(text.trim(), guide.labels, guide.code) : promptText(withApps(text, chosen), excerpt.value);
}

$('guide').onclick = guard(async () => {
  const version = epoch, read = ++reading;
  const tab = await active(true);
  const token = crypto.randomUUID();
  const [frame] = await browser.scripting.executeScript({target:{tabId:tab.id}, func:listControls, args:[token]});
  await verify(tab);
  if (version !== epoch || read !== reading || busy) return;
  if (!frame?.documentId || !frame.result) throw new Error('Open a regular web page to start.');
  // Never transfer labels beyond what fits in the local preview.
  const items = frame.result;
  while (describeControls(items).length > 16000) items.pop();
  const labels = describeControls(items);
  chosen = [];
  sourceTab = tab.id;
  attachText(labels, 'Page controls · ' + items.length);
  guide = {token, code:token.slice(0,8), tab, documentId:frame.documentId, labels, items, steps:[]};
  status('Check the control labels below. Send your request in ChatGPT, then choose Review steps here.');
  question.focus();
  render();
});
$('cancelPlan').onclick = $('endGuide').onclick = () => {
  detach();
  status('Guide ended. No further steps will run.');
};
function showStep() {
  const next = guide.steps[0];
  $('importPlan').hidden = !!next;
  $('stepView').hidden = !next;
  $('stepError').textContent = '';
  $('readPlan').hidden = !partner || !granted;
  if (!next) return;
  $('number').textContent = 'Step ' + (guide.count - guide.steps.length + 1) + ' of ' + guide.count;
  $('actionTitle').textContent = next.title;
  $('detail').textContent = next.detail;
  $('warning').textContent = next.step.action === 'fill'
    ? 'The site can read text as soon as it is entered. Never enter private information here.'
    : 'Check the destination and action before continuing. The site may respond immediately.';
  $('cancelPlan').focus();
}
function loadPlan() {
  try {
    guide.steps = parsePlan($('json').value, guide.code, guide.items);
    guide.count = guide.steps.length;
    showStep();
  } catch (e) { $('stepError').textContent = e.message; }
}
$('loadPlan').onclick = loadPlan;
$('readPlan').onclick = async () => {
  const current = guide;
  try {
    const tab = await browser.tabs.get(partner);
    if (!chatPath(tab, here)) throw new Error();
    const [frame] = await browser.scripting.executeScript({
      target:{tabId:tab.id}, func:selectedReply, args:[current.code]
    });
    if (!frame?.result) throw new Error();
    if (current !== guide || !current || current.steps.length || !$('steps').open) return;
    $('json').value = frame.result;
    loadPlan();
  } catch {
    $('stepError').textContent = 'Select just the JSON in ChatGPT, or paste it above.';
  }
};
$('plan').onclick = () => {
  if (!guide) return;
  $('site').textContent = new URL(guide.tab.url).origin;
  $('steps').showModal();
  showStep();
  if (!guide.steps.length && !$('json').value && partner && granted) $('readPlan').onclick();
};
$('run').onclick = async event => {
  // One explicit user action per step. Never act on a script-generated click
  // or automatically proceed to a second step.
  const current = guide, next = current?.steps[0];
  if (!event.isTrusted || !next || !$('steps').open || $('run').disabled) return;
  $('run').disabled = true;
  $('stepError').textContent = '';
  try {
    const tab = await browser.tabs.get(current.tab.id);
    if (tab.windowId !== here || tab.pendingUrl || tab.url !== current.tab.url || tab.incognito) throw new Error();
    await browser.tabs.update(tab.id, {active:true});
    await verify(current.tab);
    if (guide !== current || !$('steps').open) return;
    const [frame] = await browser.scripting.executeScript({
      target:{tabId:tab.id, documentIds:[current.documentId]},
      func:runControl, args:[current.token, next.step, next.item || null]
    });
    if (guide !== current || !$('steps').open) return;
    if (!frame?.result) throw new Error();
    if (next.step.action === 'open') {
      await browser.tabs.create({windowId:here, active:true, url:next.item.href});
    }
    if (current !== guide) return;
    current.steps.shift();
    if (current.steps.length) showStep();
    else {
      detach();
      status('Approved steps complete.');
    }
  } catch {
    if (guide === current) $('stepError').textContent = 'Could not verify the target or complete this step. Check the page and start a new guide.';
  } finally { $('run').disabled = false; }
};

// Connections live exclusively in the user's ChatGPT profile. Opening a
// plugin never transmits the draft, its attachment, or the source URL.
async function openPlugin(slug = '') {
  const url = chat + 'plugins' + (slug ? '/' + slug : '');
  if (!browser) return window.open(url, '_blank', 'noopener');
  await browser.windows.create({url, type:'normal', focused:true});
}
const appInputs = new Map();
for (const {name,slug} of apps) {
  const row = document.createElement('div');
  row.className = 'row';
  const input = document.createElement('input');
  input.type = 'checkbox';
  const label = document.createElement('label');
  label.className = 'check';
  label.append(input,name);
  const connect = document.createElement('button');
  connect.className = 'quiet';
  connect.textContent = 'Manage';
  connect.setAttribute('aria-label','Connect or manage ' + name);
  connect.onclick = guard(() => openPlugin(slug));
  row.append(label,connect);
  $('appList').append(row);
  appInputs.set(slug,input);
}
$('directory').onclick = guard(() => openPlugin());
$('apps').onclick = () => {
  if (busy || key || guide) return;
  for (const [slug,input] of appInputs) input.checked = chosen.includes(slug);
  $('appPicker').showModal();
};
$('useApps').onclick = () => {
  chosen = [...appInputs].filter(([,input]) => input.checked).map(([slug]) => slug);
  $('appPicker').close();
  if (chosen.length) {
    reading++;
    if (autoAttached) detach();
    status('ChatGPT will be asked to use these apps. Attach page text separately if needed.');
  } else status();
  render();
  question.focus();
};
$('fullChat').onclick = guard(async () => {
  $('appPicker').close();
  if (!browser) return window.open(chat, '_blank', 'noopener');
  const version = epoch;
  busy = true;
  render();
  try {
    if (partner) await browser.tabs.update(partner, {active:true});
    else await companion(version);
    if (epoch === version) setPageTools(false);
  } finally {
    if (epoch === version) { busy = false; render(); }
  }
});

// ChatGPT handles authentication in a normal, first-party window in this
// profile. The panel never needs to read login state, tokens or cookies.
$('account').onclick = $('login').onclick = guard(async () => {
  $('options').close();
  if (!browser) return window.open(signIn, '_blank', 'noopener');
  await browser.windows.create({url:signIn, type:'normal', focused:true});
  status('Finish signing in on ChatGPT, then return here. Your draft stays on this page.');
});

$('back').onclick = guard(() => browser.tabs.update(sourceTab, {active:true}));
$('resume').onclick = guard(() => browser.tabs.update(partner, {active:true}));

async function companion(version) {
  const current = await active();
  if (!sourceTab) sourceTab = current.id;
  if (current.id !== sourceTab && current.id !== partner) throw new Error('Return to the original page.');
  if (partner) {
    const tab = await browser.tabs.get(partner).catch(() => null);
    if (version !== epoch) return;
    const path = chatPath(tab, here);
    if (path && (!thread || path === thread)) {
      await browser.tabs.update(partner, {active:true});
      return partner;
    }
    partner = thread = null;
    throw new Error('The linked chat changed. Return to the page to start a new chat.');
  }
  if (version !== epoch) return;
  thread = null;
  const target = await openBeside(browser.tabs, current, chat);
  if (version === epoch) partner = target.id;
  return target.id;
}

async function webReply(text, version) {
  if (sharing.drafts && !fallback) {
    if (!granted) {
      granted = await browser.permissions.request(chatAccess).catch(() => false);
      if (version !== epoch) return;
      if (!granted) {
        fallback = true;
        status('Site access is off. Use the clipboard or open a short question as a URL.');
        return;
      }
    }
    const prompt = webPrompt(text);
    status('Opening ChatGPT…');
    const id = await companion(version);
    if (!id || version !== epoch) return;
    const valid = () => version === epoch && partner === id;
    const result = await transfer(browser, id, here, prompt, image, valid).catch(() => 'unavailable');
    if (!valid()) return;
    if (result === 'draft' || result === 'image') {
      question.value = '';
      chosen = [];
      detach(true);
      status(guide ? 'Send in ChatGPT. When the plan is ready, choose Review steps to load it.' :
        result === 'draft' ? 'Review and send in ChatGPT.' :
        'Check the image finished attaching before you send in ChatGPT.');
    } else if (result === 'occupied') {
      status('Your ChatGPT draft is still there. Send or clear it first, then try again.');
    } else if (result === 'manual-image') {
      status('The question is in ChatGPT. Use Copy image, then paste it next to the question.');
    } else {
      status('Check the ChatGPT tab and sign in if needed. Retry or copy the draft below.');
    }
    return;
  }
  const plan = handoff(text, guide?.labels || excerpt.value || chosen.length, image);
  if (plan.copy === 'image') {
    await navigator.clipboard.write([new ClipboardItem({'image/png':png(image)})]);
  } else if (plan.copy === 'text') {
    await navigator.clipboard.writeText(webPrompt(text));
  }
  const tab = await active();
  if (version !== epoch) return;
  const opened = await openBeside(browser.tabs, tab, plan.url);
  if (version !== epoch) return;
  sourceTab ??= tab.id;
  partner = opened.id;
  if (plan.copy) {
    status(plan.copy === 'image' ? 'Image copied. Paste in ChatGPT before copying your question.' : 'Prompt copied. Paste it in ChatGPT to send.');
  } else {
    question.value = '';
    if (browser.sidePanel.close) await browser.sidePanel.close({windowId:here}).catch(() => {});
  }
}

$('ask').onsubmit = guard(async event => {
  event.preventDefault();
  if (request) { request.abort(); return; }
  if (busy) return;
  const text = question.value.trim();
  if (!text && !image) { question.focus(); return; }
  reading++;
  const version = epoch;
  busy = true;
  render();
  try {
    if (key) await inlineReply(text || defaultImage, version);
    else await webReply(text || defaultImage, version);
  } catch (e) {
    if (version === epoch) status(e.name === 'AbortError' ? 'Stopped.' : e.message);
  } finally {
    if (version === epoch) {
      request = null;
      busy = false;
      if (partner) {
        const current = await active().catch(() => null);
        if (version !== epoch) return;
        if (current && current.id !== sourceTab && current.id !== partner) {
          clear();
          sourceTab = current.id;
        }
        setPageTools(current?.id === sourceTab);
      }
      render();
    }
  }
});

function options() {
  $('credentials').hidden = $('reply').value !== 'inline';
  $('webInfo').hidden = !$('credentials').hidden;
  $('forget').hidden = !key;
  $('settingsError').textContent = '';
}
$('reply').onchange = options;
$('settings').onclick = $('mode').onclick = () => {
  $('reply').value = key ? 'inline' : 'web';
  $('autoPage').checked = sharing.autoPage;
  $('drafts').checked = sharing.drafts;
  $('key').placeholder = key ? 'Leave blank to keep current key' : 'sk-…';
  options();
  $('options').showModal();
};
$('options').onclose = () => { $('key').value = ''; };
$('forget').onclick = guard(async () => {
  key = '';
  clear();
  $('options').close();
  await browser.permissions.remove(grants);
});
$('apply').onclick = async () => {
  try {
    const next = $('reply').value === 'inline' ? $('key').value.trim() || key : '';
    if ($('reply').value === 'inline') {
      if (!next) throw new Error('Enter an OpenAI API key.');
      if (!browser || !await browser.permissions.request(grants)) throw new Error('Allow OpenAI API access to use inline replies.');
    }
    if (next !== key && (history.length || partner || guide)) clear();
    sharing = {autoPage:$('autoPage').checked, drafts:$('drafts').checked};
    if (next) chosen = [];
    if (!sharing.autoPage && autoAttached) detach();
    if (!sharing.drafts && granted) {
      await browser.permissions.remove(chatAccess);
      granted = false;
    }
    fallback = false;
    await store.set({sharing});
    key = next;
    $('options').close();
    render();
  } catch (e) { $('settingsError').textContent = e.message; }
};

function setPageTools(enabled) {
  for (const id of ['tasks', 'capture', 'region', 'attachPage']) $(id).hidden = !enabled;
  $('guide').hidden = !!key || !enabled || !!guide;
  $('heading').textContent = enabled ? 'Ask about this page' : partner ? 'Continue in ChatGPT' : 'Ask ChatGPT';
  $('intro').textContent = enabled ? 'Review the attached text, highlight a passage or select an area.' :
    partner ? 'Return to the page to add another selection to this conversation.' :
    'Type a question below or attach an image with the picture button.';
}

async function take() {
  const job = await browser.runtime.sendMessage({type:'take',windowId:here});
  if (!job || (await active()).id !== job.tabId) return;
  if (partner === job.tabId && job.task === 'ask' && !job.selection) {
    question.focus();
    return;
  }
  const sameTab = sourceTab === job.tabId;
  sourceTab = job.tabId;
  if (sameTab && !job.fromHome && job.task === 'ask' && !job.selection &&
      (busy || question.value || image || chosen.length || guide || editTarget)) {
    question.focus();
    return;
  }
  if (!sameTab || job.fromHome || busy) clear();
  else status();
  setPageTools(!job.fromHome);
  if (job.task === 'capture') return capture();
  if (job.task === 'image') {
    question.value = job.selection || defaultImage;
    status('Paste or drop an image below, or use the picture button.');
  } else if (job.fromHome) {
    question.value = (starters[job.task] || '') + job.selection;
    if (job.clipped) status('Only the first 16,000 characters are included.');
  } else if (job.selection) {
    if (job.task === 'rewrite') return attachPage(job.task, false, job);
    attachText(job.selection, 'Selected text', job.clipped);
    question.value = effects[job.task]?.[1] || '';
  } else if (effects[job.task]) return attachPage(job.task);
  else if (sharing.autoPage && !excerpt.value) {
    question.focus();
    await attachPage(null, true).catch(() => {});
  }
  question.focus();
  render();
}
const appearance = (await store.get('appearance')).appearance;
document.documentElement.dataset.theme = appearance?.theme || 'dark';
render();
if (browser) {
  browser.tabs.onActivated.addListener(({tabId, windowId}) => {
    if (windowId !== here) return;
    if (tabId === sourceTab || tabId === partner) {
      setPageTools(tabId === sourceTab);
      return;
    }
    // tabs.create can activate the new ChatGPT tab before its promise resolves.
    if (busy && !key && !partner) return;
    sourceTab = tabId;
    clear();
    setPageTools(true);
  });
  browser.tabs.onUpdated.addListener((id, change, tab) => {
    if (id === partner && granted && change.url) {
      const path = chatPath(tab, here);
      if (thread && path && path !== thread) {
        partner = thread = null;
        status('The chat changed. Return to the source page to start a new draft.');
        render();
      } else if (path && path !== '/') thread = path;
    }
    if (id === sourceTab && (change.url || change.status === 'loading')) {
      clear();
      setPageTools(true);
    }
  });
  browser.tabs.onRemoved.addListener(id => {
    if (id === sourceTab) {
      sourceTab = null;
      clear();
    } else if (id === partner) {
      partner = thread = null;
      setPageTools(true);
      render();
    }
  });
  browser.permissions.onRemoved.addListener(permissions => {
    if (permissions.origins?.includes(chatAccess.origins[0])) {
      granted = false;
      render();
    }
  });
  browser.runtime.onMessage.addListener(msg => {
    if (msg?.type === 'ready' && msg.windowId === here) guard(take)();
  });
  browser.storage.onChanged.addListener(changes => {
    if (changes.appearance) document.documentElement.dataset.theme = changes.appearance.newValue?.theme || 'dark';
    if (changes.sharing?.newValue) {
      sharing = changes.sharing.newValue;
      render();
    }
  });
  guard(take)();
}
