// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

import {
  api, chat, signIn, apps, withApps, effects, requestBody,
  answerText, handoff, promptText, openBeside
} from './core.js';
import {chatPath, transfer} from './bridge.js';
import {describeControls, guidePrompt, parsePlan} from './guide.js';
import {$, guard, icon, status, store} from './ui.js';

import {request as command, host, options as browserOptions, binding} from './native.js';

const question = $('question');
const excerpt = $('excerpt');
const here = (await host.active()).windowId;
let key = '', image = '', history = [], request = null, busy = false, epoch = 0;
let sourceTab = null, source = null, inChat = false;
const sidebar = () => !key && profile.sidebar !== false;
function bindSource(tab) {
  source = tab;
  sourceTab = tab.id;
}
function sameDocument(tab) {
  return tab && tab.id === sourceTab && tab.documentId === source?.documentId && tab.url === source.url;
}
async function checkSource() {
  const tab = await host.tab(sourceTab);
  if (!sameDocument(tab) || tab.pendingUrl || tab.windowId !== here) {
    throw new Error('The original page changed. Review the page before sharing.');
  }
}
function chatNotice(message) {
  $('chatStatus').textContent = message;
  status(message);
}
function chatMode(visible) {
  inChat = visible;
  $('chatBar').hidden = !visible;
  document.body.classList.toggle('chatting',visible);
}
function hideChat(reset = false) {
  chatMode(false);
  if (reset) partner = thread = null;
  return command('sidebar',{mode:reset ? 'reset' : 'hide'}).catch(()=>{});
}
async function showChat(version, reload = false) {
  const tab = await command('sidebar',{mode:reload ? 'reload' : 'show'});
  if (epoch !== version) { await hideChat(); return; }
  partner = tab.id;
  thread = chatPath(tab,here);
  $('popOut').hidden = !thread || thread === '/';
  chatNotice(tab.visible ? 'Chat with your ChatGPT account here.' : 'Loading ChatGPT…');
  chatMode(true);
  render();
  return tab.id;
}
let partner = null, thread = null, editTarget = null, collapsed = false, fallback = false;
const priorSharing = (await store.get('sharing')).sharing;
let profile = await browserOptions('sharing',priorSharing).catch(()=>({}));
let sharing = {autoPage:profile.autoPage ?? priorSharing?.autoPage ?? true,
  drafts:profile.drafts ?? priorSharing?.drafts ?? true};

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
  $('openChat').hidden = !sidebar() || !!partner;
  $('openChat').disabled = busy;
  $('stopDraft').hidden = !request || !!key;
  $('reload').disabled = $('signIn').disabled = busy;
  $('popOut').disabled = busy;
  $('sources').hidden = profile.apps === false || !!key || !!guide;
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
  $('guide').hidden = profile.guide === false || !!key || $('tasks').hidden || !!guide;
  $('guide').disabled = $('plan').disabled = $('endGuide').disabled = busy;
  excerpt.readOnly = busy || !!guide;
  $('back').hidden = !partner || partner === -1;
  $('resume').hidden = !partner;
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
    key ? 'Send' : draft ? (partner ? 'Continue chat' : 'Open draft') : (sidebar() || choice.copy) ? 'Copy & open' : 'Ask ChatGPT';
  $('submit').querySelector('svg').toggleAttribute('hidden', !!request);
  $('notice').textContent = key
    ? 'Sends to OpenAI with your API key. Includes up to four prior exchanges.'
    : draft ? (image || excerpt.value || guide ? 'Shares the attachment with ChatGPT when you open the draft.' :
      sidebar() ? 'Review your draft and press Send in the sidebar.' : 'Review your draft and press Send in ChatGPT.')
    : image ? 'Paste the image in ChatGPT first. Then copy and paste your question.'
    : (sidebar() || choice.copy) ? 'Copies the prompt and excerpt. Paste in ChatGPT to send.'
    : 'Opens ChatGPT. Typed questions appear in the URL.';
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
function clear(keepText = false) {
  epoch++;
  if (partner === -1 || inChat) hideChat(true);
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
  if (!keepText) question.value = '';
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
  if (partner && partner !== -1) await host.activate(sourceTab);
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
  const tab = await host.active();
  if (!tab || tab.incognito || (needAccess && !/^https?:\/\//i.test(tab.url || ''))) {
    throw new Error('On a regular web page, click the Assistant icon or press Alt + Shift + A to allow access.');
  }
  return tab;
}
async function verify(tab) {
  const now = await active(true);
  if (now.id !== tab.id || now.url !== tab.url || now.documentId !== tab.documentId || now.pendingUrl) throw new Error('The page changed. Try again.');
}

async function attachPage(task, automatic = false, job = null) {
  const version = epoch, read = ++reading;
  const tab = await active(true);
  if (version !== epoch || read !== reading || tab.pendingUrl) return;
  if (automatic && (chosen.length || new URL(tab.url).origin === new URL(chat).origin || !sharing.autoPage)) return;
  bindSource(tab);
  const token = crypto.randomUUID();
  const selectionOnly = !!job?.selection || task === 'rewrite';
  const frame = await host.page(tab, 'readContext', [token, selectionOnly]);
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
  $('useReply').hidden = !partner || !sharing.drafts;
  $('edit').showModal();
  $('replacement').focus();
};
$('useReply').onclick = async () => {
  const target = partner;
  try {
    const tab = await host.tab(target);
    if (!chatPath(tab, here)) throw new Error();
    const frame = await host.page(tab, 'selectedReply');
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
    const tab = await host.tab(target.tabId);
    if (tab.windowId !== here || tab.pendingUrl || tab.url !== target.url) throw new Error();
    await host.activate(target.tabId);
    await verify(tab);
    if (target !== editTarget) return;
    const frame = await host.page({id:tab.id, documentId:target.documentId}, 'replaceSelection', [target.token, value]);
    if (!frame?.result) throw new Error();
    $('edit').close();
    $('replacement').value = $('original').value = '';
    detach();
    status('Selection replaced. Use Ctrl+Z in the editor to undo.');
  } catch {
    $('editError').textContent = 'Could not replace this selection. Copy your draft and reselect the text in the original editor.';
  } finally { $('replace').disabled = false; }
};

async function capture() {
  const tab = await active(true);
  const result = await command('capture', {id:tab.id});
  if (!result) throw new Error('Take a screenshot on a regular web page.');
}

async function prepareImage(blob, version) {
  const bitmap = await createImageBitmap(blob);
  try {
    const area = [0,0,bitmap.width,bitmap.height];
    const ratio = Math.min(1, 1600 / Math.max(area[2], area[3]));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(area[2] * ratio));
    canvas.height = Math.max(1, Math.round(area[3] * ratio));
    canvas.getContext('2d').drawImage(bitmap, ...area, 0, 0, canvas.width, canvas.height);
    if (version !== epoch) return;
    detach();
    image = canvas.toDataURL('image/png');
    $('preview').src = image;
    $('sourceLabel').textContent = 'Image';
    if (!question.value.trim()) question.value = defaultImage;
    status();
    render();
    question.focus();
  } finally {
    bitmap.close();
  }
}

function png(uri) {
  const bytes = Uint8Array.from(atob(uri.split(',')[1]), ch => ch.charCodeAt(0));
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
  await prepareImage(file, epoch);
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
  if (profile.guide === false) return;
  const version = epoch, read = ++reading;
  const tab = await active(true);
  const token = crypto.randomUUID();
  const frame = await host.page(tab, 'listControls', [token]);
  await verify(tab);
  if (version !== epoch || read !== reading || busy) return;
  if (!frame?.documentId || !frame.result) throw new Error('Open a regular web page to start.');
  // Never transfer labels beyond what fits in the local preview.
  const items = frame.result;
  while (describeControls(items).length > 16000) items.pop();
  const labels = describeControls(items);
  chosen = [];
  bindSource(tab);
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
  $('readPlan').hidden = !partner || !sharing.drafts;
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
    const tab = await host.tab(partner);
    if (!chatPath(tab, here)) throw new Error();
    const frame = await host.page(tab, 'selectedReply', [current.code]);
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
  if (!guide.steps.length && !$('json').value && partner && sharing.drafts) $('readPlan').onclick();
};
$('run').onclick = async event => {
  // One explicit user action per step. Never act on a script-generated click
  // or automatically proceed to a second step.
  const current = guide, next = current?.steps[0];
  if (!event.isTrusted || !next || !$('steps').open || $('run').disabled) return;
  $('run').disabled = true;
  $('stepError').textContent = '';
  try {
    const tab = await host.tab(current.tab.id);
    if (tab.windowId !== here || tab.pendingUrl || tab.url !== current.tab.url || tab.incognito) throw new Error();
    await host.activate(tab.id);
    await verify(current.tab);
    if (guide !== current || !$('steps').open) return;
    const frame = await host.page({id:tab.id, documentId:current.documentId}, 'runControl', [current.token, next.step, next.item || null]);
    if (guide !== current || !$('steps').open) return;
    if (!frame?.result) throw new Error();
    if (next.step.action === 'open') {
      await host.open(next.item.href);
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
  await host.open(url, {window:true});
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
  if (profile.apps === false) return;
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
$('openChat').onclick = $('fullChat').onclick = guard(async () => {
  $('appPicker').close();
  const version = epoch;
  busy = true;
  render();
  try {
    if (sidebar()) await showChat(version);
    else if (partner) await host.activate(partner);
    else await companion(version);
    if (epoch === version && !sidebar()) setPageTools(false);
  } finally {
    if (epoch === version) { busy = false; render(); }
  }
});

// ChatGPT handles authentication in a normal, first-party window in this
// profile. The panel never needs to read login state, tokens or cookies.
$('signIn').onclick = $('account').onclick = $('login').onclick = guard(async () => {
  $('options').close();
  await host.open(signIn, {window:true});
  chatNotice(inChat ? 'After signing in, choose Reload here.' :
    'Finish signing in on chatgpt.com, then return here. Your draft is saved in this panel.');
});

$('back').onclick = guard(() => host.activate(sourceTab));
$('resume').onclick = guard(() => partner === -1 ? showChat(epoch) : host.activate(partner));
$('browserSettings').onclick = guard(async () => {
  $('options').close();
  await command('settings');
});
$('tools').onclick = guard(async () => {
  request?.abort();
  await hideChat();
  question.focus();
});
$('stopDraft').onclick = () => request?.abort();
$('reload').onclick = guard(() => showChat(epoch,true));
$('popOut').onclick = guard(async () => {
  const path = chatPath(await host.tab(-1),here);
  if (path && path !== '/') await host.open(new URL(path,chat).href,{window:true});
});

async function companion(version) {
  const current = await active();
  if (!sourceTab) bindSource(current);
  if (current.id !== sourceTab && current.id !== partner) throw new Error('Return to the original page.');
  if (version !== epoch) return;
  if (sidebar()) return showChat(version);
  if (partner) {
    const tab = await host.tab(partner).catch(() => null);
    if (version !== epoch) return;
    const path = chatPath(tab, here);
    if (path && (!thread || path === thread)) {
      await host.activate(partner);
      return partner;
    }
    partner = thread = null;
    throw new Error('The linked chat changed. Return to the page to start a new chat.');
  }
  if (version !== epoch) return;
  thread = null;
  const target = await openBeside(host, current, chat);
  if (version === epoch) partner = target.id;
  return target.id;
}

async function webReply(text, version) {
  if (sharing.drafts && !fallback) {
    const prompt = webPrompt(text);
    request = new AbortController();
    const signal = request.signal;
    render();
    status('Opening ChatGPT…');
    const id = await companion(version);
    if (!id || version !== epoch) return;
    const valid = () => version === epoch && partner === id;
    if (inChat) chatNotice('Preparing your draft…');
    const result = await transfer(host, id, here, prompt, image, valid, source, signal).catch(() => 'unavailable');
    if (!valid()) return;
    if (result === 'draft' || result === 'image') {
      question.value = '';
      chosen = [];
      detach(true);
      chatNotice(guide ? 'Press Send, then Tools → Review steps.' :
        result === 'draft' ? 'Review and send in ChatGPT.' :
        'Check the image upload before pressing Send.');
    } else if (result === 'occupied') {
      chatNotice('Send or clear the existing draft. Your question is in Tools.');
    } else if (result === 'manual-image') {
      chatNotice('Check the draft. In Tools, copy the image and paste it here.');
    } else {
      chatNotice(signal.aborted ? 'Stopped. Check the draft before retrying.' :
        inChat ? 'Check sign-in. Open Tools to retry or copy your draft.' :
        'Check ChatGPT and sign in if needed. Retry or copy the draft below.');
    }
    return;
  }
  const plan = handoff(text, guide?.labels || excerpt.value || chosen.length, image);
  if (plan.copy === 'image') {
    await navigator.clipboard.write([new ClipboardItem({'image/png':png(image)})]);
  } else if (sidebar() || plan.copy === 'text') {
    await navigator.clipboard.writeText(webPrompt(text));
  }
  const tab = await active();
  if (version !== epoch) return;
  if (sidebar()) {
    await showChat(version);
    if (epoch === version) chatNotice(image ? 'Paste your image. Copy the question from Tools.' : 'Paste your draft here and press Send.');
    return;
  }
  const opened = await openBeside(host, tab, plan.url);
  if (version !== epoch) return;
  sourceTab ??= tab.id;
  partner = opened.id;
  if (plan.copy) {
    status(plan.copy === 'image' ? 'Image copied. Paste in ChatGPT before copying your question.' : 'Prompt copied. Paste it in ChatGPT to send.');
  } else {
    question.value = '';
    await host.close();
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
    await checkSource();
    if (version !== epoch) return;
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
          clear(true);
          bindSource(current);
        }
        setPageTools(current?.id === sourceTab && /^https?:/.test(current.url));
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
  $('reply').value = key ? 'inline' : sidebar() ? 'sidebar' : 'web';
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
});
$('apply').onclick = async () => {
  try {
    if (profile.inline === false && $('reply').value === 'inline') throw new Error('Inline replies are off in Helium settings.');
    const next = $('reply').value === 'inline' ? $('key').value.trim() || key : '';
    if ($('reply').value === 'inline') {
      if (!next) throw new Error('Enter an OpenAI API key.');
    }
    const useSidebar = next ? profile.sidebar !== false : $('reply').value === 'sidebar';
    if ((next !== key || useSidebar !== sidebar()) && (history.length || partner || guide)) clear(true);
    sharing = {autoPage:$('autoPage').checked, drafts:$('drafts').checked};
    if (next) chosen = [];
    if (!sharing.autoPage && autoAttached) detach();
    fallback = false;
    profile = await command('saveOptions',{...sharing,sidebar:useSidebar});
    await store.set({sharing});
    key = next;
    $('options').close();
    render();
  } catch (e) { $('settingsError').textContent = e.message; }
};

function setPageTools(enabled) {
  for (const id of ['tasks', 'capture', 'region', 'attachPage']) $(id).hidden = !enabled;
  $('guide').hidden = profile.guide === false || !!key || !enabled || !!guide;
  $('heading').textContent = enabled ? 'Ask about this page' : partner ? 'Continue in ChatGPT' : 'Ask ChatGPT';
  $('intro').textContent = enabled ? 'Review the attached text, highlight a passage or select an area.' :
    partner ? 'Return to the page to add another selection to this conversation.' :
    'Type a question below or attach an image with the picture button.';
}

async function take() {
  const job = await command('take');
  if (!job) return;
  const tab = await active();
  if (tab.id !== job.tabId || tab.pendingUrl || tab.documentId !== job.documentId) {
    status('The page changed. Select the text again.');
    return;
  }
  if (inChat) { request?.abort(); await hideChat(); }
  if (partner === job.tabId && job.task === 'ask' && !job.selection) {
    question.focus();
    return;
  }
  const sameTab = sameDocument(tab);
  bindSource(tab);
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
function applyProfile(next) {
  if (profile.sidebar !== next.sidebar && partner) clear(true);
  if (next.drafts === false && !key) request?.abort();
  profile = next;
  sharing = {autoPage:next.autoPage ?? sharing.autoPage, drafts:next.drafts ?? sharing.drafts};
  if (!sharing.autoPage && autoAttached) detach();
  if (next.guide === false && guide) detach();
  if (next.apps === false) {
    chosen = [];
    $('appPicker').close();
  }
  if (next.inline === false) {
    if (key) { key = ''; clear(); }
    if ($('reply').value === 'inline') $('reply').value = sidebar() ? 'sidebar' : 'web';
    $('key').value = '';
    options();
  }
  $('reply').querySelector('option[value="inline"]').disabled = next.inline === false;
  const keyHint = $('capture').querySelector('kbd');
  keyHint.textContent = binding(next,'capture');
  keyHint.hidden = !keyHint.textContent;
  document.documentElement.dataset.theme = next.theme || 'dark';
  render();
}
applyProfile(profile);
window.addEventListener('focus',()=>browserOptions().then(applyProfile).catch(()=>{}));
$('closeChat').onclick = $('closePanel').onclick = () => { request?.abort(); host.close(); };
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !document.querySelector('dialog[open]')) host.close();
});
window.addEventListener('storage', event => {
  if (!event.newValue) return;
  const next = JSON.parse(event.newValue);
  if (event.key === 'appearance') browserOptions().then(applyProfile).catch(()=>{});
  if (event.key === 'sharing') {
    sharing = next;
    if (!sharing.autoPage && autoAttached) detach();
    render();
  }
});

// Handles are scoped to the panel's browser window. A navigation, including
// a reload at the same URL, invalidates the previous document's edit plan.
async function refresh() {
  try {
    const tab = await host.active();
    if (!source || (tab.id !== sourceTab && tab.id !== partner && !busy)) {
      if (source) clear(true);
      bindSource(tab);
    }
    const original = tab.id === sourceTab ? tab : await host.tab(sourceTab).catch(()=>null);
    if (!sameDocument(original)) {
      clear(true);
      bindSource(original || tab);
      status('The page changed. Review the new page before adding an attachment.');
    }
    await take();
    if (partner) {
      const id = partner;
      const paired = await host.tab(id).catch(() => null);
      const path = chatPath(paired, here);
      if (id !== partner) return;
      if (!paired || (id !== -1 && thread && path && path !== thread)) {
        if (id === -1) await hideChat(true);
        partner = thread = null;
        status('The linked chat changed. Start a new draft to continue.');
        render();
      } else if (id === -1) {
        thread = path;
        $('popOut').hidden = !path || path === '/' || busy;
        if (inChat && paired.unreachable) chatNotice('ChatGPT could not load. Check your connection and reload.');
        else if (inChat && paired.outside) chatNotice('Sign in in a separate window, then choose Reload.');
        else if (inChat && paired.visible && $('chatStatus').textContent === 'Loading ChatGPT…') {
          chatNotice('Use Tools to attach a page or review an edit.');
        }
      } else if (path && path !== '/') thread = path;
    }
    setPageTools(tab.id === sourceTab && /^https?:/.test(tab.url));
  } catch (error) { status(error.message); }
  finally { setTimeout(refresh, 350); }
}
refresh();
