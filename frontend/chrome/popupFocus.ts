import type { ContextMenu } from '../shared';
import { RuntimeEvaluate } from './ChromePageManager';
import { watchPageInteractions } from './pageInteractions';

/** Time for focus to settle when it moves between the context menu and the page embedded in it */
const FOCUS_SETTLE_MS = 150;
/** Must be longer than {@link FOCUS_SETTLE_MS}, so a click inside the popup is still recent once focus has settled */
const RECENT_CLICK_MS = 300;

interface PopupGlobal {
  extendiumLastPointerDown?: number;
}

interface PopupPageState {
  hasFocus: boolean;
  recentlyClicked: boolean;
}

interface FocusableBrowser {
  off(event: 'focus-changed', callback: (focused: boolean) => void): void;
  on(event: 'focus-changed', callback: (focused: boolean) => void): void;
}

/**
 * Closes an extension popup once the user leaves it.
 *
 * Focus events alone can't be trusted: clicking inside the popup can report a lost focus, and the embedded page can keep
 * claiming focus after a click elsewhere. So clicks inside the popup keep it open, and interactions with other windows
 * close it.
 */
export class PopupFocusGuard {
  private readonly abortController = new AbortController();
  private hasLeft = false;
  private sessionId: string | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly close: () => void) {}

  /** The context menu around the page lost focus, which also happens when focus moves into the page */
  onMenuBlur(): void {
    this.scheduleCheck();
  }

  onPageFocusChanged(focused: boolean): void {
    if (focused) {
      this.hasLeft = false;
      clearTimeout(this.timer);
    } else {
      this.onLeft();
    }
  }

  /** Start tracking clicks inside the popup, and interactions with the other windows */
  start(sessionId: string, otherWindows: Window[], mainBrowser?: FocusableBrowser, ignoredElement?: Element): void {
    const { signal } = this.abortController;
    if (signal.aborted) return;
    this.sessionId = sessionId;

    RuntimeEvaluate(sessionId, trackClicks).catch((error: unknown) => {
      console.error('[Extendium] Failed to track popup clicks', error);
    });

    for (const otherWindow of otherWindows) {
      otherWindow.addEventListener(
        'pointerdown',
        (event) => {
          // The extension button toggles the popup itself
          if (ignoredElement?.contains(event.target as Node) === true) return;
          this.close();
        },
        { capture: true, signal },
      );
      otherWindow.addEventListener(
        'focus',
        () => {
          this.onLeft();
        },
        { signal },
      );
    }

    watchPageInteractions(signal, (interaction) => {
      if (interaction === 'pointerdown') {
        this.close();
      } else {
        this.onLeft();
      }
    }).catch((error: unknown) => {
      console.error('[Extendium] Failed to watch web pages for clicks', error);
    });

    const onMainBrowserFocus = (focused: boolean): void => {
      if (focused) this.onLeft();
    };
    mainBrowser?.on('focus-changed', onMainBrowserFocus);
    signal.addEventListener('abort', () => {
      mainBrowser?.off('focus-changed', onMainBrowserFocus);
    });
  }

  stop(): void {
    clearTimeout(this.timer);
    this.abortController.abort();
  }

  private onLeft(): void {
    this.hasLeft = true;
    this.scheduleCheck();
  }

  private scheduleCheck(): void {
    if (this.abortController.signal.aborted) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.check();
    }, FOCUS_SETTLE_MS);
  }

  private async check(): Promise<void> {
    const { hasLeft, sessionId, timer } = this;
    this.hasLeft = false;

    const page: PopupPageState =
      sessionId === undefined
        ? { hasFocus: false, recentlyClicked: false }
        : await RuntimeEvaluate(sessionId, getPageState, [RECENT_CLICK_MS]).catch(() => ({
            hasFocus: false,
            recentlyClicked: false,
          }));

    // A newer event arrived while waiting for the page, or the popup is already closed
    if (this.timer !== timer || this.abortController.signal.aborted) return;
    if (page.recentlyClicked || (!hasLeft && page.hasFocus)) return;

    this.close();
  }
}

/** All open steam windows except the popup itself */
export function getOtherWindows(contextMenu: ContextMenu): Window[] {
  // The window is missing once the menu has been closed
  const menuWindow = contextMenu.m_popupContextMenu.window as Window | undefined;

  return Array.from(g_PopupManager.m_mapPopups.values())
    .map((popup) => popup.window as Window | undefined)
    .filter((popupWindow) => popupWindow !== undefined && popupWindow !== menuWindow) as Window[];
}

// The functions below are serialized and run inside the popup page

function trackClicks(): void {
  window.addEventListener(
    'pointerdown',
    () => {
      (globalThis as PopupGlobal).extendiumLastPointerDown = Date.now();
    },
    true,
  );
}

function getPageState(recentClickMs: number): PopupPageState {
  const lastPointerDown = (globalThis as PopupGlobal).extendiumLastPointerDown ?? 0;

  return { hasFocus: document.hasFocus(), recentlyClicked: Date.now() - lastPointerDown < recentClickMs };
}
