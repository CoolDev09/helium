// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

import {effects} from './core.js';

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
  if (name === 'select-area') openPanel(tab, 'capture');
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
      ['capture', 'Ask about a screen area', ['page', 'image']],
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
  openPanel(tab, info.menuItemId, info.selectionText || '');
});
