// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

import {$,icon,store} from './ui.js';
import {host,request,options} from './native.js';
import {runShot} from './providers.js';
import {selectArea,crop} from './capture.js';

const names = {chatgpt:'ChatGPT',perplexity:'Perplexity',google:'Google Lens'};
const card = $('card'), input = $('queryShot');
const buttons = [...document.querySelectorAll('[data-provider]')];
let selected = 'chatgpt', running = false, ready = false;
let current = null, shot = null, region = null;
let defaultTask = 'explain';
const prompts = {
  explain:'Explain this screenshot clearly and concisely.',
  text:'Extract the text from this screenshot, preserving its layout.',
  translate:'Translate the text in this screenshot into English.',
  solve:'Solve the problem in this screenshot and explain each step.'
};
async function resize() {
  if (!region || card.hidden) return;
  const {x,y,w,h} = region;
  await request('resize', {x:Math.round(x),y:Math.round(y),w:Math.round(w),h:Math.round(h),
    height:Math.ceil(card.getBoundingClientRect().height)});
}
function closeCard() {
  if (current) current.cancelled = true;
  host.close().catch(() => {});
}
function choose(provider) {
  selected = provider;
  for (const button of buttons) button.setAttribute('aria-pressed',String(button.dataset.provider === selected));
  input.placeholder = selected === 'google' ? 'Add to your image search…' : ({text:'Extract the text…',translate:'Translate to English…',solve:'Solve step by step…'})[defaultTask] || 'Explain this screenshot…';
  $('sendShot').title = 'Ask ' + names[provider] + ' (Enter)';
  input.focus();
}
function setBusy(value) {
  running = value;
  input.readOnly = running;
  for (const button of buttons) button.disabled = running;
  $('sendShot').disabled = !ready;
  $('sendShot').setAttribute('aria-label', running ? 'Stop' : 'Ask ' + names[selected]);
  $('sendShot').title = running ? 'Stop' : 'Ask ' + names[selected] + ' (Enter)';
  $('sendShot').replaceChildren(icon(running ? 'stop' : 'arrow'));
}
for (const button of buttons) button.onclick = () => choose(button.dataset.provider);
$('dismiss').onclick = closeCard;
document.onkeydown = event => {
  if (event.key === 'Escape') closeCard();
};
$('zoom').onclick = () => {
  $('large').hidden = !$('large').hidden;
  $('zoom').setAttribute('aria-expanded',String(!$('large').hidden));
};
input.onkeydown = event => {
  if (event.key === 'Enter' && !event.isComposing && !event.shiftKey) {
    event.preventDefault();
    if (!running) $('askShot').requestSubmit();
  }
};
$('copyAnswer').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('answer').textContent);
    $('copyAnswer').textContent = 'Copied';
  } catch { $('progress').textContent = 'Select the answer and press Ctrl+C to copy.'; }
};
$('view').onclick = async () => {
  if (!current?.tabId) return;
  current.viewed = true;
  await host.activate(current.tabId);
};
$('askShot').onsubmit = event => {
  event.preventDefault();
  if (!ready) return;
  if (running) {
    current.cancelled = true;
    request('release').catch(() => {});
    current = null;
    setBusy(false);
    $('progress').textContent = 'Stopped. The service may already have received the question.';
    return;
  }
  $('result').hidden = false;
  $('large').hidden = true;
  $('zoom').setAttribute('aria-expanded','false');
  $('by').textContent = names[selected];
  $('answer').textContent = '';
  $('progress').textContent = 'Preparing the crop…';
  $('copyAnswer').textContent = 'Copy';
  $('copyAnswer').hidden = $('view').hidden = $('answer').hidden = true;
  setBusy(true);
  const job = current = {provider:selected, cancelled:false};
  const query = input.value.trim() || (selected === 'google' ? '' : prompts[defaultTask]);
  const post = msg => {
    if (job !== current || job.cancelled) return;
    if (msg.text) {
      $('answer').textContent = msg.text;
      $('copyAnswer').hidden = $('answer').hidden = false;
    }
    $('progress').textContent = msg.status || '';
    $('view').hidden = !job.tabId;
    $('view').title = 'Open '+names[job.provider]+' and stop automatic delivery';
    if (msg.done) setBusy(false);
  };
  request('release').then(async () => {
    await store.set({shotProvider:selected}).catch(() => {});
    if (!job.cancelled) await runShot(host,shot,job.provider,query,job,post);
  }).catch(error => post({done:true,status:error.message || 'Could not complete this request.'}));
};

// This document lives in a browser-owned view. The source page never
// receives a copy of the screenshot, the query or the provider response.
async function begin() {
  const tab = await host.active();
  const preview = $('screen');
  preview.src = await request('snapshot');
  await preview.decode();
  const box = await selectArea();
  if (!box || box.w < 4 || box.h < 4) return closeCard();
  shot = {...tab, image:await crop(preview.src,box)};
  $('crop').src = $('large').src = shot.image;
  preview.removeAttribute('src');
  preview.remove();
  region = box;
  const profile = await options().catch(()=>({}));
  document.documentElement.dataset.theme = profile.theme || 'dark';
  defaultTask = Object.hasOwn(prompts,profile.imageTask) ? profile.imageTask : 'explain';
  const provider = Object.hasOwn(names,profile.provider) ? profile.provider :
    (await store.get('shotProvider')).shotProvider;
  ready = true;
  card.hidden = input.disabled = false;
  choose(Object.hasOwn(names,provider) ? provider : 'chatgpt');
  setBusy(false);
  await resize();
  new ResizeObserver(() => resize().catch(closeCard)).observe(card);
  input.focus();
}
begin().catch(closeCard);
