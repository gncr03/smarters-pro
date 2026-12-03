import {useEffect, useRef} from 'react';

interface UseTvRemoteOptions {
  onBack?: () => boolean | void;
  disabled?: boolean;
}

type BackEntry = {
  id: number;
  handler: () => boolean | void;
};

declare global {
  interface Window {
    __SMARTERS_HANDLE_TV_BACK__?: () => 'handled' | 'exit';
  }
}

let nextBackId = 1;
const backStack: BackEntry[] = [];

function isActivelyEditableInput(el: HTMLElement | null): boolean {
  if (!el) return false;
  if (el.tagName === 'TEXTAREA') {
    return !(el as HTMLTextAreaElement).readOnly;
  }
  if (el.tagName === 'INPUT') {
    const input = el as HTMLInputElement;
    if (
      input.type === 'checkbox' ||
      input.type === 'radio' ||
      input.type === 'button' ||
      input.type === 'submit' ||
      input.type === 'range' ||
      input.type === 'file'
    ) {
      return false;
    }
    if (input.readOnly) return false;
    return true;
  }
  return el.isContentEditable;
}

/**
 * Registers a LIFO Android TV / Remote Back handler.
 * Topmost mounted overlay/modal handles Back first; returning true stops propagation.
 */
export function useTvBackHandler(
  handler: () => boolean | void,
  enabled = true
) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled) return;
    const id = nextBackId++;
    const entry: BackEntry = {
      id,
      handler: () => handlerRef.current(),
    };
    backStack.push(entry);
    return () => {
      const idx = backStack.findIndex((item) => item.id === id);
      if (idx !== -1) backStack.splice(idx, 1);
    };
  }, [enabled]);
}

export function triggerTvBack(): boolean {
  // 1. If a text input is actively open for typing, close keyboard first
  const active = document.activeElement as HTMLElement | null;
  if (isActivelyEditableInput(active) && active) {
    active.blur();
    return true;
  }

  // 2. If native browser/WebView fullscreen is active, exit fullscreen first
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
    return true;
  }

  // 3. Walk LIFO back handlers from topmost overlay down to root shell
  for (let i = backStack.length - 1; i >= 0; i--) {
    const res = backStack[i].handler();
    if (res !== false) {
      return true;
    }
  }

  return false;
}

function isFocusableElement(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.offsetWidth === 0 && el.offsetHeight === 0) return false;
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false;
  const tag = el.tagName;
  if (tag === 'BUTTON' || tag === 'A' || tag === 'SELECT') return true;
  if (tag === 'INPUT' && (el as HTMLInputElement).type !== 'hidden') return true;
  if (el.getAttribute('role') === 'button') return true;
  const tabIndex = el.getAttribute('tabindex');
  return tabIndex !== null && tabIndex !== '-1';
}

function getFocusableEntries(): Array<{el: HTMLElement; rect: DOMRect}> {
  const selector = [
    'button:not([disabled])',
    '[role="button"]:not([aria-disabled="true"])',
    'a[href]',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(', ');

  const nodes = document.querySelectorAll<HTMLElement>(selector);
  const entries: Array<{el: HTMLElement; rect: DOMRect}> = [];
  const vh = window.innerHeight || 1080;
  const vw = window.innerWidth || 1920;

  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    if (el.offsetWidth === 0 && el.offsetHeight === 0) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    // Skip elements far outside the visible TV viewport to keep D-Pad scan under 1ms
    if (rect.bottom < -450 || rect.top > vh + 450 || rect.right < -250 || rect.left > vw + 250) {
      continue;
    }
    entries.push({el, rect});
  }
  return entries;
}

function focusElementFast(el: HTMLElement) {
  el.focus({preventScroll: true});
  el.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'auto'});
}

function isBackKeyEvent(e: KeyboardEvent): boolean {
  if (
    e.key === 'Escape' ||
    e.key === 'GoBack' ||
    e.key === 'BrowserBack' ||
    e.key === 'XF86Back' ||
    e.key === 'Back'
  ) {
    return true;
  }
  // Android KEYCODE_BACK (4), Escape (27), Tizen (10009), WebOS (461)
  if (e.keyCode === 4 || e.keyCode === 27 || e.keyCode === 10009 || e.keyCode === 461) {
    return true;
  }
  return false;
}

export function useTvRemoteNavigation({onBack, disabled = false}: UseTvRemoteOptions = {}) {
  // Register root back handler at the bottom of the LIFO stack
  useTvBackHandler(() => {
    if (!onBack) return false;
    const result = onBack();
    return result !== false;
  }, !disabled && Boolean(onBack));

  // Attempt native landscape lock where browser/WebView permits
  useEffect(() => {
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (orientation: string) => Promise<void>;
    };
    if (orientation && typeof orientation.lock === 'function') {
      orientation.lock('landscape').catch(() => {
        // Ignored on desktop browsers where orientation lock requires fullscreen
      });
    }
  }, []);

  // Bridge for Android TV MainActivity.java native KEYCODE_BACK & browser popstate
  useEffect(() => {
    if (disabled) return;

    window.__SMARTERS_HANDLE_TV_BACK__ = () => {
      const handled = triggerTvBack();
      return handled ? 'handled' : 'exit';
    };

    // Keep a sentinel history entry so mobile/WebView system back fires popstate cleanly
    if (typeof window !== 'undefined' && window.history?.pushState) {
      const state = window.history.state as {smartersSentinel?: boolean} | null;
      if (!state?.smartersSentinel) {
        try {
          window.history.pushState({smartersSentinel: true}, '', window.location.href);
        } catch {
          // Ignore in restricted iframe origins
        }
      }
    }

    const handlePopState = () => {
      const handled = triggerTvBack();
      if (handled && window.history?.pushState) {
        try {
          window.history.pushState({smartersSentinel: true}, '', window.location.href);
        } catch {
          // Ignore
        }
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      delete window.__SMARTERS_HANDLE_TV_BACK__;
    };
  }, [disabled]);

  useEffect(() => {
    if (disabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      const isEditingText = isActivelyEditableInput(active);

      // Android TV / Remote Back button handling
      if (isBackKeyEvent(e) || (e.key === 'Backspace' && !isEditingText)) {
        const handled = triggerTvBack();
        if (handled) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }

      const arrows = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
      if (!arrows.includes(e.key)) return;

      // Only allow Left/Right cursor movement when user explicitly unlocked text editing
      if (isEditingText && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        return;
      }

      // O(1) fast-path for vertical lists (categories, channels, menus) with zero full-DOM scan
      if (active && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        const sibling =
          e.key === 'ArrowDown' ? active.nextElementSibling : active.previousElementSibling;
        if (isFocusableElement(sibling)) {
          const ar = active.getBoundingClientRect();
          const sr = sibling.getBoundingClientRect();
          const sameColumn = Math.abs(ar.left - sr.left) < 28 && Math.abs(ar.width - sr.width) < 40;
          const correctDir = e.key === 'ArrowDown' ? sr.top > ar.top + 4 : sr.top < ar.top - 4;
          if (sameColumn && correctDir) {
            e.preventDefault();
            focusElementFast(sibling);
            return;
          }
        }
      }

      const entries = getFocusableEntries();
      if (entries.length === 0) return;

      const activeEntry = active ? entries.find((item) => item.el === active) : undefined;
      if (!activeEntry) {
        e.preventDefault();
        // Prefer focusing a non-input control first so TV focus starts on content/menu
        const firstPreferred =
          entries.find((item) => item.el.tagName !== 'INPUT' && item.el.tagName !== 'TEXTAREA') ||
          entries[0];
        focusElementFast(firstPreferred.el);
        return;
      }

      const currentRect = activeEntry.rect;
      const cx = currentRect.left + currentRect.width / 2;
      const cy = currentRect.top + currentRect.height / 2;

      let bestEl: HTMLElement | null = null;
      let bestScore = Infinity;

      for (let i = 0; i < entries.length; i++) {
        const candidate = entries[i];
        if (candidate.el === active) continue;
        const r = candidate.rect;
        const tx = r.left + r.width / 2;
        const ty = r.top + r.height / 2;
        const dx = tx - cx;
        const dy = ty - cy;

        let primaryDist = 0;
        let secondaryDist = 0;

        if (e.key === 'ArrowRight') {
          if (dx <= 6) continue;
          primaryDist = dx;
          secondaryDist = Math.abs(dy);
        } else if (e.key === 'ArrowLeft') {
          if (dx >= -6) continue;
          primaryDist = -dx;
          secondaryDist = Math.abs(dy);
        } else if (e.key === 'ArrowDown') {
          if (dy <= 6) continue;
          primaryDist = dy;
          secondaryDist = Math.abs(dx);
        } else if (e.key === 'ArrowUp') {
          if (dy >= -6) continue;
          primaryDist = -dy;
          secondaryDist = Math.abs(dx);
        }

        // Strongly favor elements aligned along the movement axis
        const score = primaryDist + secondaryDist * 2.4;
        if (score < bestScore) {
          bestScore = score;
          bestEl = candidate.el;
        }
      }

      if (bestEl) {
        e.preventDefault();
        focusElementFast(bestEl);
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [disabled]);
}
