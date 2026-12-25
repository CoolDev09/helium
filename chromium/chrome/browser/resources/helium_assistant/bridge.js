// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.

// The following functions are injected separately into the isolated world of
// one top-level document. Never send the rest of an editor to the extension.
export function readContext(token, selectionOnly) {
  const field = document.activeElement;
  const selection = window.getSelection();
  const input = field?.matches('textarea, input[type="text"], input:not([type]), input[type="search"]');
  const editor = field?.isContentEditable;
  const limit = 16000;
  const clip = (text, selected) => ({
    text: text.slice(0, limit), clipped: text.length > limit, selection: selected
  });
  if (field?.matches('input,textarea') || editor) {
    if ((!input && !editor) || field.closest('[autocomplete*="password"], [autocomplete*="cc-"], [autocomplete*="one-time-code"]')) return null;
    const start = field.selectionStart, end = field.selectionEnd;
    const range = editor && selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
    if (editor && (!range || !field.contains(range.commonAncestorContainer))) return null;
    const selected = input ? field.value.slice(start, end) : range.toString();
    if (!selected.trim()) return null;
    const result = clip(selected, true);
    if (!token || result.clipped || field.readOnly || field.disabled) return result;

    // Retain an undoable edit target only in the source document. Reject a
    // stale draft even if another field now contains the same passage.
    const before = input ? field.value : field.textContent;
    globalThis.heliumEdit = {
      token,
      replace(value) {
        function valid() {
          if (!field.isConnected || field.readOnly || field.disabled ||
              !field.checkVisibility({visibilityProperty:true, opacityProperty:true})) return false;
          if (input) return field.matches('textarea, input[type="text"], input:not([type]), input[type="search"]') &&
            field.value === before && (field.maxLength < 0 || before.length - selected.length + value.length <= field.maxLength) &&
            (field.tagName === 'TEXTAREA' || !/[\r\n]/.test(value));
          return field.isContentEditable && field.textContent === before &&
            field.contains(range.commonAncestorContainer) && range.toString() === selected;
        }
        if (!valid()) return false;
        field.focus();
        if (document.activeElement !== field || !valid()) return false;
        if (input) field.setSelectionRange(start, end);
        else {
          selection.removeAllRanges();
          selection.addRange(range);
        }
        return document.activeElement === field && valid() && document.execCommand('insertText', false, value);
      }
    };
    setTimeout(() => {
      if (globalThis.heliumEdit?.token === token) delete globalThis.heliumEdit;
    }, 600000);
    result.edit = true;
    return result;
  }
  const selected = selection?.toString().trim();
  if (selected) return clip(selected, true);
  if (selectionOnly) return null;
  const root = document.querySelector('article, [role="main"], main') || document.body;
  if (!root) return null;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = '';
  while (text.length <= limit && walk.nextNode()) {
    const parent = walk.currentNode.parentElement;
    if (!parent || parent.closest('script,style,noscript,form,textarea,input,select,button,[hidden],[aria-hidden="true"],[contenteditable],nav,aside,footer') ||
        !parent.checkVisibility({visibilityProperty:true, opacityProperty:true})) continue;
    const part = walk.currentNode.textContent.trim();
    if (part) text += part + ' ';
  }
  return clip(text.trim(), false);
}

export function replaceSelection(token, value) {
  const edit = globalThis.heliumEdit;
  if (!value.trim() || edit?.token !== token) return false;
  delete globalThis.heliumEdit;
  return edit.replace(value);
}

export function selectedReply(pageCode = '') {
  if (location.origin !== 'https://chatgpt.com') return '';
  // Only on Review steps, inspect the latest response's code block for
  // this guide's code. No full conversation or unrelated reply is returned.
  if (pageCode && /^[a-f0-9]{8}$/.test(pageCode)) {
    const replies = document.querySelectorAll('[data-message-author-role="assistant"]');
    const block = replies[replies.length - 1]?.querySelector('pre code');
    const payload = block?.textContent || '';
    if (payload.length <= 12000 && payload.includes(pageCode)) return payload;
  }
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return '';
  const node = selection.getRangeAt(0).commonAncestorContainer;
  const el = node.nodeType === 1 ? node : node.parentElement;
  if (!el?.closest('[data-message-author-role="assistant"]')) return '';
  return selection.toString().trim();
}

// This runs once per user request in the paired ChatGPT tab. Only fill an
// empty, visible web composer. Never click Send, type into login fields,
// extract a conversation, or talk to a private ChatGPT endpoint.
export async function fillComposer(path, text, image) {
  const allowed = () => location.origin === 'https://chatgpt.com' &&
    location.pathname === path && /^\/(?:c\/[\w-]+\/?)?$/.test(path) &&
    document.visibilityState === 'visible';
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  for (let i = 0; i < 60; i++) {
    if (!allowed()) return 'away';
    const field = document.querySelector('#prompt-textarea');
    if (!field || !field.checkVisibility({visibilityProperty:true, opacityProperty:true}) ||
        (!field.isContentEditable && field.tagName !== 'TEXTAREA')) {
      await wait(125);
      continue;
    }
    const textarea = field.tagName === 'TEXTAREA';
    const content = () => textarea ? field.value : field.innerText;
    if (field.readOnly || field.disabled || field.getAttribute('aria-disabled') === 'true') return 'unavailable';
    if (content().trim() || field.closest('form')?.querySelector('[data-testid="remove-file-button"],[data-testid="stop-button"]')) return 'occupied';
    field.focus();
    if (!allowed() || document.activeElement !== field || content().trim()) return 'occupied';
    if (!document.execCommand('insertText', false, text)) return 'unavailable';
    await wait(100);
    const normalize = s => s.replace(/\s+/gu, ' ').trim();
    if (!allowed() || !field.isConnected || normalize(content()) !== normalize(text)) return 'check';
    if (!image) return 'draft';
    const bytes = Uint8Array.from(atob(image.split(',')[1]), ch => ch.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'selection.png', {type:'image/png'}));
    const paste = new ClipboardEvent('paste', {clipboardData:data, bubbles:true, cancelable:true, composed:true});
    field.dispatchEvent(paste);
    return paste.defaultPrevented ? 'image' : 'manual-image';
  }
  return 'unavailable';
}

export function chatPath(tab, windowId) {
  if (!tab?.url || tab.windowId !== windowId || tab.incognito || tab.pendingUrl) return null;
  const url = new URL(tab.url);
  return url.origin === 'https://chatgpt.com' && /^\/(?:c\/[\w-]+\/?)?$/.test(url.pathname) &&
    !url.search && !url.hash ? url.pathname : null;
}

export async function transfer(browser, target, windowId, text, image, valid) {
  // A newly created tab can still contain about:blank. Retry only before
  // injection, never after any possible insertion.
  for (let i = 0; i < 60 && valid(); i++) {
    const tab = await browser.tabs.get(target);
    if (!valid() || !tab.active || tab.windowId !== windowId) return 'away';
    const path = chatPath(tab, windowId);
    if (path && tab.status !== 'loading') {
      const [frame] = await browser.scripting.executeScript({
        target:{tabId:target}, func:fillComposer, args:[path, text, image]
      });
      return frame?.result || 'unavailable';
    }
    if (tab.status !== 'loading' && !tab.pendingUrl && tab.url !== 'about:blank') return 'unavailable';
    await new Promise(resolve => setTimeout(resolve, 160));
  }
  return 'unavailable';
}
