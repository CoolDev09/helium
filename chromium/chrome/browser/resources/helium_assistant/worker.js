// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

import {effects} from './core.js';
import {captureRegion,claimShot} from './capture.js';
import {providers,runShot} from './providers.js';

function startCapture(tab) {
  if (!tab?.id || tab.incognito) return;
  captureRegion(tab).catch(() => {
    chrome.action.setBadgeText({tabId:tab.id,text:'!'}).catch(()=>{});
    chrome.action.setTitle({tabId:tab.id,title:'Take a screenshot on a regular web page'}).catch(()=>{});
    setTimeout(() => {
      chrome.action.setBadgeText({tabId:tab.id,text:''}).catch(()=>{});
      chrome.action.setTitle({tabId:tab.id,title:'Ask ChatGPT'}).catch(()=>{});
    },4000);
  });
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'snip') return;
  const shot = claimShot(port.sender);
  if (!shot) { port.disconnect(); return; }
  let current, connected = true;
  const touch = info => {
    if (current && info.tabId === current.tabId) current.viewed = true;
  };
  chrome.tabs.onActivated.addListener(touch);
  async function release(job) {
    if (!job) return;
    job.cancelled = true;
    if (!job.tabId || job.viewed) return;
    const tab = await chrome.tabs.get(job.tabId).catch(()=>null);
    if (!tab || job.viewed || tab.active || tab.windowId !== shot.windowId || !tab.url ||
        !providers[job.provider].origins.includes(new URL(tab.url).origin)) return;
    await chrome.tabs.remove(job.tabId).catch(()=>{});
  }
  port.onDisconnect.addListener(()=>{
    connected = false;
    chrome.tabs.onActivated.removeListener(touch);
    release(current);
  });
  port.onMessage.addListener(msg => {
    if (msg.type === 'cancel') {
      release(current);
      current = null;
      port.postMessage({done:true,status:'Stopped. The service may already have received the question.'});
      return;
    }
    if (msg.type === 'view' && current?.tabId) {
      current.viewed = true;
      chrome.tabs.update(current.tabId,{active:true}).catch(()=>{});
      return;
    }
    if (msg.type !== 'ask' || !Object.hasOwn(providers,msg.provider) ||
        typeof msg.query !== 'string' || msg.query.length>2000 || current?.running) return;
    release(current);
    const job = current = {running:true,provider:msg.provider};
    function post(value) {
      if (!connected || current !== job || job.cancelled) return;
      if (value.done) job.running = false;
      port.postMessage({...value,view:value.done && !!job.tabId});
    }
    // Request optional access synchronously on the user's Ask gesture.
    runShot(chrome,shot,msg.provider,msg.query,job,post).catch(e=>{
      post({done:true,status:e.message || 'Could not complete this request.'});
    }).finally(()=>{ if (job.cancelled) release(job); });
  });
  chrome.storage.local.get(['appearance','shotProvider']).then(prefs=>{
    if (connected) port.postMessage({type:'ready',image:shot.image,
      theme:prefs.appearance?.theme,provider:prefs.shotProvider});
  });
});

// Pending requests live briefly in the worker, never in persistent storage.
const pending = new Map();
function openPanel(tab, task = 'ask', selection = '', fromHome = false) {
  if (!tab?.id || tab.incognito) return;
  const request = {tabId: tab.id, task, fromHome, clipped: selection.length > 16000,
    selection: selection.slice(0, 16000)};
  pending.set(tab.windowId, request);
  setTimeout(() => {
    if (pending.get(tab.windowId) === request) pending.delete(tab.windowId);
  }, 15000);
  return chrome.sidePanel.open({windowId: tab.windowId}).then(() => {
    chrome.runtime.sendMessage({type: 'ready', windowId: tab.windowId}).catch(() => {});
    return true;
  }).catch(() => { pending.delete(tab.windowId); return false; });
}

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (msg?.type === 'capture' && sender.url === chrome.runtime.getURL('panel.html')) {
    chrome.tabs.get(msg.tabId).then(tab=>{
      if (!tab.active || tab.windowId !== msg.windowId) throw new Error('The page changed.');
      return captureRegion(tab);
    }).then(()=>send({ok:true}),e=>send({error:e.message}));
    return true;
  }
  if (msg?.type === 'home' && sender.url === chrome.runtime.getURL('home.html') &&
      sender.tab && !sender.tab.incognito) {
    openPanel(sender.tab, msg.task, msg.text, true).then(send);
    return true;
  }
  if (msg?.type !== 'take' || sender.url !== chrome.runtime.getURL('panel.html')) return;
  const item = pending.get(msg.windowId);
  pending.delete(msg.windowId);
  send(item || null);
});
chrome.action.onClicked.addListener(tab => openPanel(tab));
// Keep the commands namespace intact during Helium's domain substitution.
const {commands} = chrome;
commands.onCommand.addListener((name, tab) => {
  if (name === 'select-area') startCapture(tab);
  if (name === 'rewrite') openPanel(tab, 'rewrite');
});

function icon() {
  const canvas = new OffscreenCanvas(64, 64);
  const c = canvas.getContext('2d');
  c.lineWidth = 5;
  c.lineJoin = 'round';
  c.strokeStyle = '#a1aaa9';
  c.stroke(new Path2D('M12 43 A24 24 0 1 1 23 52 L7 57 Z'));
  c.fillStyle = c.strokeStyle;
  for (const x of [21,32,43]) {
    c.beginPath();
    c.arc(x, 30, 3, 0, Math.PI * 2);
    c.fill();
  }
  chrome.action.setIcon({imageData: c.getImageData(0, 0, 64, 64)});
}
chrome.runtime.onStartup.addListener(icon);
chrome.runtime.onInstalled.addListener(() => {
  icon();
  chrome.contextMenus.removeAll(() => {
    const items = [
      ['capture', 'Ask about a screenshot', ['page', 'image']],
      ['summary', 'Summarize this page', ['page']],
      ['ask', 'Ask about selection', ['selection']],
      ...Object.entries(effects).filter(([id]) => id !== 'summary')
        .map(([id, [title]]) => [id, title, ['selection']])
    ];
    for (const [id, title, contexts] of items) {
      chrome.contextMenus.create({id, title, contexts, documentUrlPatterns: ['https://*/*', 'http://*/*']});
    }
  });
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'capture') return startCapture(tab);
  openPanel(tab, info.menuItemId, info.selectionText || '');
});
