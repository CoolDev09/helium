// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

import {webAddress, destination, searchEngine, engines} from './core.js';
import {$, guard, icon, status, store} from './ui.js';

import {request, options, binding} from './native.js';

const query = $('query');
const prefs = {theme: 'dark', background: 'plain', showTools: true, showLinks: true, links: []};
let editing = -1;
let settings = {};
function applySettings(next) {
  settings = next;
  for (const key of ['theme','background','showTools','showLinks']) {
    if (key in next) prefs[key] = next[key];
  }
  for (const [id, modifiers, shortcut] of [
    ['perplexity', {}, 'Enter'], ['google', {shiftKey:true}, 'Shift + Enter'],
    ['chatgpt', {ctrlKey:true}, 'Ctrl + Enter']
  ]) {
    const engine = searchEngine(modifiers, settings);
    const button = $(id);
    const keys = document.createElement('kbd');
    keys.textContent = shortcut;
    keys.hidden = next.showKeys === false;
    const label = engines[engine]+(engine==='chatgpt' ? ' · draft' : '');
    button.replaceChildren(keys, document.createTextNode(label));
    button.title = engine === 'chatgpt' ? 'Open in ChatGPT ('+shortcut+'). Check the draft and press Send if needed.' :
      'Search with '+engines[engine]+' ('+shortcut+')';
    button.onclick = () => navigate(engine);
  }
  const name = engines[searchEngine({},settings)];
  query.placeholder = 'Search '+name+' or enter a URL';
  query.setAttribute('aria-label',query.placeholder);
  $('side').hidden = next.showAssistant === false;
  const shortcut = binding(next,'ask');
  $('side').title = 'Ask ChatGPT'+(shortcut?' ('+shortcut+')':'');
  render();
}

function navigate(engine = searchEngine({},settings)) {
  const url = destination(query.value, engine);
  if (url) location.assign(url);
  else {
    query.focus();
    status(query.value.trim() ? 'Open browser addresses in the address bar above.' : '');
  }
}
$('search').onsubmit = event => { event.preventDefault(); navigate(); };
query.onkeydown = event => {
  if (event.key !== 'Enter' || event.isComposing) return;
  event.preventDefault();
  const engine = searchEngine(event,settings);
  if (engine) navigate(engine);
};
query.oninput = () => status();
for (const button of document.querySelectorAll('#side,[data-task]')) {
  button.onclick = guard(async () => {
    const text = query.value.trim();
    const ok = await request('home', {task: button.dataset.task || 'ask', text});
    if (!ok) throw new Error('The assistant could not open. Return to the active tab and try again.');
  });
}

function render() {
  document.documentElement.dataset.theme = prefs.theme;
  document.body.dataset.background = prefs.background;
  const tools = [...document.querySelectorAll('[data-task]')];
  for (const button of tools) {
    const task = button.dataset.task;
    button.hidden = settings['show'+task[0].toUpperCase()+task.slice(1)] === false;
  }
  document.querySelector('.tools').hidden = !prefs.showTools || tools.every(button=>button.hidden);
  $('shortcuts').hidden = !prefs.showLinks;
  $('add').hidden = !prefs.showLinks || prefs.links.length >= 8;
  $('shortcuts').replaceChildren();
  prefs.links.forEach(({name, url}, i) => {
    if (!webAddress(url)) return;
    const item = document.createElement('div');
    const link = document.createElement('a');
    link.href = url;
    const initial = document.createElement('b');
    initial.textContent = Array.from(name)[0].toUpperCase();
    const label = document.createElement('span');
    label.textContent = name;
    link.append(initial, label);
    const edit = document.createElement('button');
    edit.className = 'icon';
    edit.setAttribute('aria-label', 'Edit ' + name);
    edit.append(icon('write'));
    edit.onclick = () => editor(i);
    item.append(link, edit);
    $('shortcuts').append(item);
  });
}
async function save() {
  render();
  await store.set({appearance: prefs});
}
function editor(i) {
  editing = i;
  $('editorTitle').textContent = i < 0 ? 'Add shortcut' : 'Edit shortcut';
  $('name').value = prefs.links[i]?.name || '';
  $('address').value = prefs.links[i]?.url || '';
  $('address').setCustomValidity('');
  $('remove').hidden = i < 0;
  $('editor').showModal();
  $('name').focus();
}
$('name').oninput = () => $('name').setCustomValidity('');
$('address').oninput = () => $('address').setCustomValidity('');
$('saveLink').onsubmit = guard(async event => {
  event.preventDefault();
  const url = webAddress($('address').value);
  const name = $('name').value.trim();
  if (!name || !url) {
    const field = name ? $('address') : $('name');
    field.setCustomValidity(name ? 'Use an HTTP or HTTPS website.' : 'Give this shortcut a name.');
    field.reportValidity();
    return;
  }
  prefs.links[editing < 0 ? prefs.links.length : editing] = {name, url};
  $('editor').close();
  await save();
});
$('add').onclick = () => editor(-1);
$('remove').onclick = guard(async () => {
  if (editing < 0) return;
  prefs.links.splice(editing, 1);
  $('editor').close();
  await save();
});
$('style').onclick = () => {
  for (const id of ['theme','background','showTools','showLinks']) {
    const field = $(id);
    const prop = field.type === 'checkbox' ? 'checked' : 'value';
    field[prop] = prefs[id];
    field.onchange = guard(async () => {
      applySettings(await request('saveOptions',{[id]:field[prop]}));
      await save();
    });
  }
  $('options').showModal();
};
const saved = (await store.get('appearance')).appearance;
Object.assign(prefs, saved);
applySettings(await options('appearance',saved).catch(()=>({})));
window.addEventListener('focus',()=>options().then(applySettings).catch(()=>{}));
window.addEventListener('storage', event => {
  if (event.key === 'appearance' && event.newValue) {
    prefs.links = JSON.parse(event.newValue).links || [];
    options().then(applySettings).catch(render);
  }
});

// Two quiet contour fans. Shape scales with the window without a wallpaper download.
for (let n = 0; n < 26; n++) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M-20 ' + (90 + n * 9) + ' C360 ' + (510 - n * 8) +
    ' 880 ' + (240 + n * 13) + ' 1460 ' + (45 + n * 6));
  $('landscape').append(path);
}

$('browserSettings').onclick = guard(async () => {
  $('options').close();
  await request('settings');
});
