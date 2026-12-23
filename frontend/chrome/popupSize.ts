import type { Size } from 'components/ExtensionBar/ExtensionButton';
import { MAX_EVALUATION_MS, RuntimeEvaluate } from './ChromePageManager';

const RETRY_DELAY_MS = 250;
const MAX_CONSECUTIVE_FAILURES = 5;

/**
 * Follows the content size of an extension popup until `isActive` returns false.
 *
 * Popups often render their content with js after the document has loaded, so measuring once is not enough.
 */
export async function watchPopupSize(
  sessionId: string,
  isActive: () => boolean,
  onSize: (size: Size) => void,
): Promise<void> {
  let lastSize: Size | null = null;
  let failures = 0;

  while (isActive()) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const size: Size = await RuntimeEvaluate(sessionId, waitForPopupSizeChange, [lastSize, MAX_EVALUATION_MS]);
      if (!isActive()) return;

      failures = 0;
      if (size.width === lastSize?.width && size.height === lastSize.height) continue;
      lastSize = size;
      onSize(size);
    } catch (error) {
      if (!isActive()) return;

      // The evaluation is aborted when the popup navigates or reloads, so try again on the new document
      failures++;
      if (failures >= MAX_CONSECUTIVE_FAILURES) {
        console.error('[Extendium] Failed to measure extension popup', error);

        return;
      }
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => {
        setTimeout(resolve, RETRY_DELAY_MS);
      });
    }
  }
}

/**
 * Resolves once the content size differs from `lastSize`, or with the current size after `timeoutMs`.
 *
 * This function is serialized and runs inside the popup page, so it can't reference anything outside its own body.
 */
export async function waitForPopupSizeChange(lastSize: Size | null, timeoutMs: number): Promise<Size> {
  // Same limits as chrome @see https://developer.chrome.com/docs/extensions/reference/api/action#popup
  const MIN_SIZE = 25;
  const MAX_WIDTH = 800;
  const MAX_HEIGHT = 600;

  function clamp(value: number, max: number): number {
    return Math.min(Math.max(Math.ceil(value), MIN_SIZE), max);
  }

  function getSize(): Size {
    const root = document.documentElement;
    const originalStyle = root.getAttribute('style');
    const { scrollX, scrollY } = window;

    // Let the content decide the size, otherwise block elements just report the current window size
    const overrides: [string, string][] = [
      ['width', 'min-content'],
      ['min-width', '0'],
      ['max-width', 'none'],
      ['height', 'auto'],
      ['min-height', '0'],
      ['max-height', 'none'],
      ['transition', 'none'],
    ];
    for (const [property, value] of overrides) {
      root.style.setProperty(property, value, 'important');
    }

    const width = clamp(root.getBoundingClientRect().width, MAX_WIDTH);

    // The height depends on how the content wraps at the final width
    root.style.setProperty('width', `${width}px`, 'important');
    let height = root.getBoundingClientRect().height;
    for (const elem of document.body.children) {
      if (elem.checkVisibility()) height = Math.max(height, elem.getBoundingClientRect().bottom + window.scrollY);
    }

    if (originalStyle === null) {
      root.removeAttribute('style');
    } else {
      root.setAttribute('style', originalStyle);
    }
    window.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });

    return { width, height: clamp(height, MAX_HEIGHT) };
  }

  if (document.readyState === 'loading') {
    await new Promise<void>((resolve) => {
      document.addEventListener(
        'DOMContentLoaded',
        () => {
          resolve();
        },
        { once: true },
      );
    });
  }

  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    function finish(size: Size): void {
      clearTimeout(timer);
      clearTimeout(timeout);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener('load', schedule);
      resolve(size);
    }

    function check(): void {
      timer = undefined;
      const size = getSize();
      // Nothing has been rendered yet, keep the initial window size until there is something to show
      if (lastSize === null && size.width <= MIN_SIZE) return;
      if (lastSize !== null && size.width === lastSize.width && size.height === lastSize.height) return;

      finish(size);
    }

    function schedule(): void {
      timer ??= setTimeout(check, 30);
    }

    const timeout = setTimeout(() => {
      finish(getSize());
    }, timeoutMs);
    const resizeObserver = new ResizeObserver(schedule);
    const mutationObserver = new MutationObserver(schedule);

    resizeObserver.observe(document.body);
    mutationObserver.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('load', schedule);
    schedule();
  });
}
