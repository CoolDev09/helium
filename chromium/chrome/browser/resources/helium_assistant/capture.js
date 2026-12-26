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
    dialog.onclose = cancel;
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

export async function crop(data, region) {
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

