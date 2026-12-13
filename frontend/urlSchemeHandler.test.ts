/// <reference types="bun" />

import { expect, mock, test } from 'bun:test';

const openExtensionManagerPopup = mock();

mock.module('extensions-manager/ExtensionManagerPopup', () => ({ openExtensionManagerPopup }));
mock.module('stores/extensionsStore', () => ({ useExtensionsStore: {} }));
mock.module('windowManagement', () => ({ createOptionsWindow: mock() }));

const { handleUrlScheme } = await import('./urlSchemeHandler');

test('opens the manager home screen from its Steam URL', () => {
  handleUrlScheme(0, 'steam://extendium/manager');

  expect(openExtensionManagerPopup).toHaveBeenLastCalledWith(null);
});

test('passes a manager subpage through from its Steam URL', () => {
  handleUrlScheme(0, 'steam://extendium/manager/settings');

  expect(openExtensionManagerPopup).toHaveBeenLastCalledWith('settings');
});
