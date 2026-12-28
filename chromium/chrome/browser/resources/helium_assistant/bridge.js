// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

export function chatPath(tab, windowId) {
  if (!tab?.url || tab.windowId !== windowId || tab.incognito || tab.pendingUrl) return null;
  const url = new URL(tab.url);
  return url.origin === 'https://chatgpt.com' && /^\/(?:c\/[\w-]+\/?)?$/.test(url.pathname) &&
    !url.search && !url.hash ? url.pathname : null;
}

// The browser validates the destination and source document on each call.
// Never retry a write after an ambiguous result. Only poll the same token.
export async function transfer(host, target, windowId, text, image, valid, source, signal) {
  const token = crypto.randomUUID();
  const deadline = AbortSignal.timeout(25000);
  const stop = signal ? AbortSignal.any([signal,deadline]) : deadline;
  let destination, done = false;
  const abort = () => { if (destination) host.page(destination,'cancelDraft',[token]).catch(()=>{}); };
  const stopped = new Promise(resolve => stop.addEventListener('abort',()=>resolve(null),{once:true}));
  const until = promise => Promise.race([promise,stopped]);
  const pause = () => until(new Promise(resolve=>setTimeout(resolve,160)));
  try {
    while (valid() && !stop.aborted) {
      const tab = await until(host.tab(target));
      if (!valid() || stop.aborted) break;
      if (!tab?.active || tab.windowId !== windowId) return 'away';
      if (tab.unreachable || tab.outside) return 'unavailable';
      const path = chatPath(tab, windowId);
      if (path && (!tab.embedded || tab.visible)) {
        destination = tab;
        let frame = await until(host.page(tab,'startDraft',[token,path,text,image],source));
        while (frame?.result === 'pending' && valid() && !stop.aborted) {
          await pause();
          if (!valid() || stop.aborted) break;
          frame = await until(host.page(tab,'draftStatus',[token],source));
        }
        if (!valid() || stop.aborted) break;
        done = !!frame?.result;
        return frame?.result || 'unavailable';
      }
      if (!tab.pendingUrl && tab.status !== 'loading' && tab.url !== 'about:blank') return 'unavailable';
      await pause();
    }
    return deadline.aborted ? 'timeout' : 'away';
  } finally {
    if (!done) abort();
  }
}
