// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

import {api, grants, effects, pixels, requestBody, answerText, handoff, promptText, openBeside} from './core.js';
import {$, guard, icon, status, store} from './ui.js';

const question = $('question');
const excerpt = $('excerpt');
const browser = globalThis.chrome?.runtime?.id ? chrome : null;
const here = browser ? (await browser.windows.getCurrent()).id : -1;
let key = '', image = '', history = [], request = null, busy = false, epoch = 0;
let sourceTab = null;
const defaultImage = 'What is in this image? Explain the important details.';
const starters = {
  write: 'Help me write a clear, natural draft about ',
  study: 'Quiz me one question at a time on ',
  research: 'Research the following topic and cite primary sources where possible: '
};

function render() {
  const choice = handoff(question.value.trim(), excerpt.value, image);
  $('mode').querySelector('span').textContent = key ? 'GPT-5 mini' : 'ChatGPT';
  $('empty').hidden = history.length > 0;
  $('attachment').hidden = !(image || excerpt.value || $('sourceLabel').textContent);
  $('preview').hidden = !image;
  $('copyQuestion').hidden = !!key || !image || !question.value.trim();
  $('copyQuestion').disabled = busy;
  excerpt.hidden = !!image;
  $('submit').disabled = busy && !request;
  $('submit').querySelector('span').textContent = request ? 'Stop' :
    key ? 'Send' : choice.copy ? 'Copy & open' : 'Ask ChatGPT';
  $('submit').querySelector('svg').toggleAttribute('hidden', !!request);
  $('notice').textContent = key
    ? 'Sends to OpenAI with your API key. Includes up to four prior exchanges.'
    : image ? 'Paste the image in ChatGPT first. Then copy and paste your question.'
    : choice.copy ? 'Copies the prompt and excerpt. Paste in ChatGPT to send.'
    : 'Opens ChatGPT beside this tab. Typed questions appear in the URL.';
  for (const el of document.querySelectorAll('#tasks button, #capture, #ask .icon, #mode, #settings, #detach')) el.disabled = busy;
  question.readOnly = excerpt.readOnly = busy;
}
function detach() {
  image = '';
  $('preview').removeAttribute('src');
  excerpt.value = '';
  $('sourceLabel').textContent = '';
  render();
}
function clear() {
  epoch++;
  request?.abort();
  request = null;
  busy = false;
  history = [];
  $('messages').replaceChildren();
  question.value = '';
  status();
  detach();
}
$('copyQuestion').onclick = guard(async () => {
  await navigator.clipboard.writeText(question.value.trim());
  status('Question copied. Paste it alongside the image.');
});
$('reset').onclick = () => { clear(); question.focus(); };
$('detach').onclick = () => { detach(); status(); question.focus(); };
question.oninput = render;
excerpt.oninput = render;
question.onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!busy) $('ask').requestSubmit();
  }
};

function attachText(text, label, clipped = false) {
  detach();
  excerpt.value = text.slice(0, 16000);
  $('sourceLabel').textContent = label + ((clipped || text.length > 16000) ? ' · excerpt' : '');
  if (clipped || text.length > 16000) status('Only the first 16,000 characters are attached. You can edit them below.');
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

// Runs in the top frame only, after an explicit request. Skip forms and editors.
function readPage() {
  const selection = window.getSelection()?.toString().trim();
  if (selection) return {text: selection.slice(0,16000), clipped: selection.length > 16000, selection: true};
  const root = document.querySelector('article, [role="main"], main') || document.body;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = '';
  while (text.length <= 16000 && walk.nextNode()) {
    const parent = walk.currentNode.parentElement;
    if (!parent || parent.closest('script,style,noscript,form,textarea,input,select,button,[hidden],[aria-hidden="true"],[contenteditable],nav,aside,footer') ||
        !parent.checkVisibility({visibilityProperty: true, opacityProperty: true})) continue;
    const part = walk.currentNode.textContent.trim();
    if (part) text += part + ' ';
  }
  return {text: text.slice(0,16000).trim(), clipped: text.length > 16000};
}

async function attachPage(task) {
  const version = epoch;
  const tab = await active(true);
  if (version !== epoch) return;
  const [result] = await browser.scripting.executeScript({target: {tabId: tab.id}, func: readPage});
  await verify(tab);
  if (version !== epoch) return;
  if (!result?.result?.text) throw new Error('No readable text. Select a passage or a screen area instead.');
  const source = result.result;
  attachText(source.text, source.selection ? 'Selected text' : 'Page text', source.clipped);
  if (task) question.value = effects[task][1];
  question.focus();
  render();
}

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
  detach();
  bubble('assistant', answer);
}

async function webReply(text, version) {
  const plan = handoff(text, excerpt.value, image);
  if (plan.copy === 'image') {
    await navigator.clipboard.write([new ClipboardItem({'image/png':png(image)})]);
  } else if (plan.copy === 'text') {
    await navigator.clipboard.writeText(promptText(text,excerpt.value));
  }
  const tab = await active();
  if (version !== epoch) return;
  await openBeside(browser.tabs, tab, plan.url);
  if (version !== epoch) return;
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
    if (next !== key && history.length) clear();
    key = next;
    $('options').close();
    render();
  } catch (e) { $('settingsError').textContent = e.message; }
};

function setPageTools(enabled) {
  for (const id of ['tasks', 'capture', 'region', 'attachPage']) $(id).hidden = !enabled;
  $('heading').textContent = enabled ? 'Ask about this page' : 'Ask ChatGPT';
  $('intro').textContent = enabled ? 'Preview page text or select an area of the screen.' :
    'Type a question below or attach an image with the picture button.';
}

async function take() {
  const job = await browser.runtime.sendMessage({type:'take',windowId:here});
  if (!job || (await active()).id !== job.tabId) return;
  const sameTab = sourceTab === job.tabId;
  sourceTab = job.tabId;
  setPageTools(!job.fromHome);
  if (!job.fromHome && sameTab && job.task === 'ask' && !job.selection) {
    question.focus();
    return;
  }
  clear();
  if (job.task === 'capture') return capture();
  if (job.task === 'image') {
    question.value = job.selection || defaultImage;
    status('Paste or drop an image below, or use the picture button.');
  } else if (job.fromHome) {
    question.value = (starters[job.task] || '') + job.selection;
    if (job.clipped) status('Only the first 16,000 characters are included.');
  } else if (job.selection) {
    attachText(job.selection, 'Selected text', job.clipped);
    question.value = effects[job.task]?.[1] || starters[job.task] || '';
  } else if (effects[job.task]) return attachPage(job.task);
  question.focus();
  render();
}
const appearance = (await store.get('appearance')).appearance;
document.documentElement.dataset.theme = appearance?.theme || 'dark';
render();
if (browser) {
  browser.tabs.onActivated.addListener(({tabId, windowId}) => {
    if (windowId !== here || tabId === sourceTab) return;
    // Keep copy instructions visible while opening the ChatGPT split.
    if (busy && !key) return;
    sourceTab = tabId;
    clear();
    setPageTools(true);
  });
  browser.runtime.onMessage.addListener(msg => {
    if (msg?.type === 'ready' && msg.windowId === here) guard(take)();
  });
  browser.storage.onChanged.addListener(changes => {
    if (changes.appearance) document.documentElement.dataset.theme = changes.appearance.newValue?.theme || 'dark';
  });
  guard(take)();
}
