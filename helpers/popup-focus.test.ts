import { afterEach, beforeEach, expect, mock, test } from 'bun:test';

let page = { hasFocus: false, recentlyClicked: false };
mock.module('../frontend/chrome/ChromePageManager', () => ({
  RuntimeEvaluate: async (_sessionId: string, fn: { name: string }) =>
    Promise.resolve(fn.name === 'getPageState' ? page : undefined),
}));
let onInteraction: (interaction: 'focus' | 'pointerdown') => void = () => undefined;
mock.module('../frontend/chrome/pageInteractions', () => ({
  watchPageInteractions: async (_signal: AbortSignal, callback: typeof onInteraction) => {
    onInteraction = callback;
  },
}));
const { PopupFocusGuard } = await import('../frontend/chrome/popupFocus');

type FocusCallback = (focused: boolean) => void;

let closed = 0;
let guard: InstanceType<typeof PopupFocusGuard>;
let otherWindow: EventTarget;
let browserCallbacks: Set<FocusCallback>;
const button = { contains: (target: unknown): boolean => target === otherWindow } as unknown as Element;

function start(ignored?: Element): void {
  guard.start(
    'session',
    [otherWindow as Window],
    {
      on: (_event, callback) => browserCallbacks.add(callback),
      off: (_event, callback) => browserCallbacks.delete(callback),
    },
    ignored,
  );
}

beforeEach(() => {
  page = { hasFocus: false, recentlyClicked: false };
  closed = 0;
  otherWindow = new EventTarget();
  browserCallbacks = new Set();
  guard = new PopupFocusGuard(() => {
    closed++;
    guard.stop();
  });
});
afterEach(() => {
  guard.stop();
});

test('stays open when clicking inside reports a lost focus', async () => {
  start();
  page = { hasFocus: false, recentlyClicked: true };
  guard.onMenuBlur();
  guard.onPageFocusChanged(false);
  otherWindow.dispatchEvent(new Event('focus'));
  await Bun.sleep(200);
  expect(closed).toBe(0);
});

test('stays open when focus moves from the menu into the page', async () => {
  start();
  page.hasFocus = true;
  guard.onMenuBlur();
  await Bun.sleep(200);
  expect(closed).toBe(0);
});

test('stays open when the page gets focus back', async () => {
  start();
  guard.onPageFocusChanged(false);
  guard.onPageFocusChanged(true);
  await Bun.sleep(200);
  expect(closed).toBe(0);
});

test('closes when focus is lost even if the page still claims it', async () => {
  start();
  page.hasFocus = true;
  guard.onPageFocusChanged(false);
  guard.onMenuBlur();
  await Bun.sleep(200);
  expect(closed).toBe(1);
});

test('closes when the store page gets focus', async () => {
  start();
  page.hasFocus = true;
  for (const callback of browserCallbacks) callback(true);
  await Bun.sleep(200);
  expect(closed).toBe(1);
  expect(browserCallbacks.size).toBe(0);
});

test('closes once when pressing in another window, without any focus event', () => {
  start();
  page.hasFocus = true;
  otherWindow.dispatchEvent(new Event('pointerdown'));
  otherWindow.dispatchEvent(new Event('pointerdown'));
  expect(closed).toBe(1);
});

test('leaves presses on the extension button to the button', () => {
  start(button);
  otherWindow.dispatchEvent(new Event('pointerdown'));
  expect(closed).toBe(0);
});

test('closes when pressing in the store page after clicking inside', () => {
  start();
  page = { hasFocus: true, recentlyClicked: true };
  onInteraction('pointerdown');
  expect(closed).toBe(1);
});

test('stays open when clicking inside briefly focuses the store page', async () => {
  start();
  page = { hasFocus: true, recentlyClicked: true };
  onInteraction('focus');
  await Bun.sleep(200);
  expect(closed).toBe(0);
});
