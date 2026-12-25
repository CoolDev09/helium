// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

import {pixels} from './core.js';

// Use the top layer so sticky headers and embedded frames cannot obscure the picker.
export function selectArea() {
  globalThis.heliumDismissShot?.();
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
      if (globalThis.heliumDismissShot === cancel) delete globalThis.heliumDismissShot;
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
    globalThis.heliumDismissShot = cancel;
    dialog.showModal();
    window.addEventListener('blur', cancel, {once:true});
    window.addEventListener('resize', cancel, {once:true});
  });
}

// Only the extension frame sees the cropped pixels, query and result.
// The host page receives no messages containing these values.
export function mountCard(region, url) {
  globalThis.heliumDismissShot?.();
  const host = document.createElement('div');
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0 auto auto 0!important;';
  const root = host.attachShadow({mode:'closed'});
  const frame = document.createElement('iframe');
  frame.popover = 'manual';
  frame.title = 'Ask about screenshot';
  frame.style.cssText = 'position:fixed;inset:auto;margin:0;padding:0;border:0;box-sizing:border-box;background:transparent;border-radius:18px;color-scheme:normal;box-shadow:0 14px 52px #0004,0 1px 5px #0002;';
  const origin = new URL(url).origin;
  let height = 212;
  function position() {
    const w = Math.min(390, innerWidth - 20);
    const h = Math.min(height, innerHeight - 20);
    const right = region.x + region.w + 12;
    const left = region.x - w - 12;
    let x = right, y = region.y;
    if (right + w > innerWidth - 10) {
      if (left >= 10) x = left;
      else {
        x = region.x + (region.w - w) / 2;
        y = region.y + region.h + 12;
        if (y + h > innerHeight - 10 && region.y > h + 20) y = region.y - h - 12;
      }
    }
    Object.assign(frame.style, {width:w+'px',height:h+'px',
      left:Math.round(Math.max(10,Math.min(x,innerWidth-w-10)))+'px',
      top:Math.round(Math.max(10,Math.min(y,innerHeight-h-10)))+'px'});
  }
  function close() {
    window.removeEventListener('message',message);
    window.removeEventListener('resize',position);
    window.removeEventListener('pagehide',close);
    if (globalThis.heliumDismissShot === close) delete globalThis.heliumDismissShot;
    host.remove();
  }
  function message(event) {
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    if (event.data?.close === true) close();
    else if (Number.isFinite(event.data?.height)) {
      height = Math.max(120,Math.min(680,Math.ceil(event.data.height)));
      position();
    }
  }
  globalThis.heliumDismissShot = close;
  window.addEventListener('message',message);
  window.addEventListener('resize',position);
  window.addEventListener('pagehide',close);
  frame.src = url;
  frame.referrerPolicy = 'no-referrer';
  frame.allow = 'clipboard-write';
  root.append(frame);
  document.documentElement.append(host);
  position();
  frame.showPopover();
  frame.focus();
}

async function crop(data, region) {
  const bytes = Uint8Array.from(atob(data.split(',')[1]), c=>c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes],{type:'image/png'}));
  try {
    const box = pixels(region, bitmap.width, bitmap.height);
    if (!box) throw new Error('Select a larger area.');
    const ratio = Math.min(1,1600/Math.max(box[2],box[3]));
    const w = Math.max(1,Math.round(box[2]*ratio)), h = Math.max(1,Math.round(box[3]*ratio));
    const canvas = new OffscreenCanvas(w,h);
    canvas.getContext('2d').drawImage(bitmap,...box,0,0,w,h);
    const blob = await canvas.convertToBlob({type:'image/png'});
    const view = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let i=0;i<view.length;i+=16384) binary += String.fromCharCode(...view.subarray(i,i+16384));
    return 'data:image/png;base64,' + btoa(binary);
  } finally { bitmap.close(); }
}

const pending = new Map();
export async function captureRegion(tab) {
  if (!tab?.id || tab.incognito || !/^https?:\/\//.test(tab.url || '')) {
    throw new Error('Take a screenshot on a regular web page.');
  }
  const [picked] = await chrome.scripting.executeScript({target:{tabId:tab.id},func:selectArea});
  const region = picked?.result;
  if (!region || region.w < 4 || region.h < 4) return;
  async function verify() {
    const [current] = await chrome.tabs.query({windowId:tab.windowId,active:true});
    if (current?.id !== tab.id || current.url !== tab.url || current.pendingUrl || current.incognito) {
      throw new Error('The active page changed. Take a new screenshot.');
    }
  }
  await verify();
  const data = await chrome.tabs.captureVisibleTab(tab.windowId, {format:'png'});
  await verify();
  const image = await crop(data, region);
  await verify();
  const url = chrome.runtime.getURL('snip.html') + '?id=' + crypto.randomUUID();
  pending.set(url,{id:tab.id,windowId:tab.windowId,image});
  setTimeout(()=>pending.delete(url),20000);
  await chrome.scripting.executeScript({target:{tabId:tab.id,documentIds:[picked.documentId]},
    func:mountCard,args:[region,url]});
}

// A publicly loadable extension frame has no powers until its exact one-use
// address is redeemed in the source tab within 20 seconds of a real capture.
export function claimShot(sender) {
  const shot = pending.get(sender.url);
  if (!shot || sender.id !== chrome.runtime.id || !sender.frameId || sender.tab?.incognito ||
      sender.tab?.id !== shot.id || sender.tab.windowId !== shot.windowId) return null;
  pending.delete(sender.url);
  return shot;
}
