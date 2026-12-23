import { ChromeDevToolsProtocol } from '@steambrew/client';
import { MAX_EVALUATION_MS, RuntimeEvaluate } from './ChromePageManager';

export type PageInteraction = 'focus' | 'pointerdown';

/**
 * Reports clicks and focus in all open web pages, like the store, until `signal` is aborted.
 *
 * These pages are separate browsers, so their events never reach the steam windows they are shown in.
 */
export async function watchPageInteractions(
  signal: AbortSignal,
  onInteraction: (interaction: PageInteraction) => void,
): Promise<void> {
  const { targetInfos } = await ChromeDevToolsProtocol.send('Target.getTargets');
  const pages = targetInfos.filter((target) => target.type === 'page' && isWebPage(target.url));

  await Promise.all(pages.map(async (page) => watchPage(page.targetId, signal, onInteraction)));
}

function isWebPage(url: string): boolean {
  // The steam ui itself is served from steamloopback.host
  return /^https?:/.test(url) && new URL(url).hostname !== 'steamloopback.host';
}

async function watchPage(
  targetId: string,
  signal: AbortSignal,
  onInteraction: (interaction: PageInteraction) => void,
): Promise<void> {
  if (signal.aborted) return;
  const { sessionId } = await ChromeDevToolsProtocol.send('Target.attachToTarget', { targetId, flatten: true });

  function detach(): void {
    ChromeDevToolsProtocol.send('Target.detachFromTarget', { sessionId }).catch(() => {
      /* The page is already gone */
    });
  }

  if (isAborted(signal)) {
    detach();

    return;
  }
  signal.addEventListener('abort', detach, { once: true });

  const evaluationArgs: [number] = [MAX_EVALUATION_MS];

  try {
    while (!isAborted(signal)) {
      // eslint-disable-next-line no-await-in-loop
      const interaction: PageInteraction | null = await RuntimeEvaluate(sessionId, waitForInteraction, evaluationArgs);
      if (interaction !== null && !isAborted(signal)) onInteraction(interaction);
    }
  } catch (error) {
    // Detaching, closing or navigating the page aborts the evaluation
    if (!isAborted(signal)) console.warn('[Extendium] Stopped watching page for clicks', error);
  }
}

/** Separate function because typescript assumes that `aborted` can't change during an await */
function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

/** Resolves with null after `timeoutMs`. This function is serialized and runs inside the web page */
async function waitForInteraction(timeoutMs: number): Promise<PageInteraction | null> {
  return new Promise((resolve) => {
    const controller = new AbortController();

    const timeout = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, timeoutMs);

    function onEvent(event: Event): void {
      clearTimeout(timeout);
      controller.abort();
      resolve(event.type as PageInteraction);
    }

    window.addEventListener('pointerdown', onEvent, { capture: true, signal: controller.signal });
    window.addEventListener('focus', onEvent, { signal: controller.signal });
  });
}
