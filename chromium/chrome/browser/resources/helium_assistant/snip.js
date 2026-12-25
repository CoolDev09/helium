// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

import {$,icon} from './ui.js';

const names = {chatgpt:'ChatGPT',perplexity:'Perplexity',google:'Google Lens'};
const card = $('card'), input = $('queryShot');
const buttons = [...document.querySelectorAll('[data-provider]')];
let selected = 'chatgpt', running = false, ready = false;
const port = chrome.runtime.connect({name:'snip'});
// Preserve the pending crop while the user is typing. The worker discards
// it with the port and never writes page data to the extension's storage.
const heartbeat = setInterval(()=>port.postMessage({type:'keep'}),22000);
function resize() {
  parent.postMessage({height:card.getBoundingClientRect().height},'*');
}
new ResizeObserver(resize).observe(card);
function closeCard() {
  clearInterval(heartbeat);
  port.disconnect();
  parent.postMessage({close:true},'*');
}
function choose(provider) {
  selected = provider;
  for (const button of buttons) button.setAttribute('aria-pressed',String(button.dataset.provider === selected));
  input.placeholder = selected === 'google' ? 'Add to your image search…' : 'Explain this screenshot…';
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
$('view').onclick = () => port.postMessage({type:'view'});
$('askShot').onsubmit = event => {
  event.preventDefault();
  if (!ready) return;
  if (running) { port.postMessage({type:'cancel'}); return; }
  $('result').hidden = false;
  $('large').hidden = true;
  $('zoom').setAttribute('aria-expanded','false');
  $('by').textContent = names[selected];
  $('answer').textContent = '';
  $('progress').textContent = 'Waiting for site access…';
  $('copyAnswer').textContent = 'Copy';
  $('copyAnswer').hidden = $('view').hidden = $('answer').hidden = true;
  setBusy(true);
  port.postMessage({type:'ask',provider:selected,query:input.value.trim()});
};
port.onMessage.addListener(msg => {
  if (msg.type === 'ready') {
    $('crop').src = $('large').src = msg.image;
    if (msg.theme) document.documentElement.dataset.theme = msg.theme;
    ready = true;
    input.disabled = false;
    choose(Object.hasOwn(names,msg.provider) ? msg.provider : 'chatgpt');
    setBusy(false);
    return;
  }
  if (msg.text) {
    $('answer').textContent = msg.text;
    $('copyAnswer').hidden = $('answer').hidden = false;
  }
  $('progress').textContent = msg.status || '';
  $('view').hidden = !msg.view;
  if (msg.done) setBusy(false);
});
port.onDisconnect.addListener(()=>{
  clearInterval(heartbeat);
  ready = false;
  setBusy(false);
  $('view').hidden = true;
  $('result').hidden = false;
  $('progress').textContent = 'This capture expired. Press Alt+Shift+S to try again.';
});
