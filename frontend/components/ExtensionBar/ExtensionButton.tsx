import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Extension } from '@extension/Extension';
import { showContextMenu } from '@steambrew/client';
import { getOtherWindows, PopupFocusGuard } from 'chrome/popupFocus';
import { watchPopupSize } from 'chrome/popupSize';
import { BrowserView } from 'components/BrowserView';
import { ExtensionAction } from 'components/ExtensionAction';
import { overrideContextMenuCancel } from 'contextMenuOveride';
import React, { CSSProperties, JSX, MouseEvent, useEffect, useRef } from 'react';
import { ContextMenu } from '../../shared';
import { showExtensionContextMenu } from './ExtensionContextMenu';
// TODO: figure out how to keep the popup open but reload the content on open
const KEEP_OPEN = false;

export interface Size {
  readonly height: number;
  readonly width: number;
}

export function ExtensionButton({ extension }: { readonly extension: Extension }): JSX.Element {
  const contextMenuWindowRef = useRef<Window | null>(null);
  const popupContextMenuRef = useRef<ContextMenu | undefined>(undefined);
  const focusGuardRef = useRef<PopupFocusGuard | undefined>(undefined);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenOnPointerDownRef = useRef<boolean>(false);
  const resizeCallbackRef = useRef<((size: Size) => void) | undefined>(undefined);

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: extension.id });

  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 1000 : undefined,
  };

  // Cleanup to close context menu on unmount
  useEffect(() => {
    return (): void => {
      focusGuardRef.current?.stop();
      popupContextMenuRef.current?.Hide();
      popupContextMenuRef.current?.Close?.();
    };
  }, []);

  function closePopup(): void {
    focusGuardRef.current?.stop();
    // It may already have been hidden by steam, for example with escape
    if (popupContextMenuRef.current?.visible === true) popupContextMenuRef.current.Hide();
    popupContextMenuRef.current = undefined;
  }

  function onBrowserViewCreated(sessionId: string): void {
    const contextMenu = popupContextMenuRef.current;
    if (contextMenu === undefined) return;

    focusGuardRef.current?.start(
      sessionId,
      getOtherWindows(contextMenu),
      (window as Partial<Pick<Window, 'MainWindowBrowserManager'>>).MainWindowBrowserManager?.m_browser,
      buttonRef.current ?? undefined,
    );
    watchPopupSize(
      sessionId,
      () => popupContextMenuRef.current === contextMenu,
      (size) => {
        resizeCallbackRef.current?.(size);
      },
    );
  }

  function onBrowserViewClosed(): void {
    if (popupContextMenuRef.current) {
      popupContextMenuRef.current.Hide();
      popupContextMenuRef.current.Close?.();
    }
  }

  function createPopupContextMenu(targetElement: Element | null | undefined, clickEvent?: MouseEvent): void {
    if (popupContextMenuRef.current || extension.action.popupUrl === undefined) return;

    // Reset focus tracking for new context menu
    focusGuardRef.current?.stop();
    const focusGuard = new PopupFocusGuard(closePopup);
    focusGuardRef.current = focusGuard;

    // Debug feature to keep the popup open to view the logs/content
    const keepOpen = clickEvent !== undefined && clickEvent.ctrlKey && clickEvent.altKey;
    const title = `${extension.name} - Popup`;

    popupContextMenuRef.current = showContextMenu(
      <ExtensionAction
        onResizeCallback={(callback: (size: Size) => void) => {
          resizeCallbackRef.current = callback;
        }}
      >
        <BrowserView
          expectedParentPopupTitle={title}
          url={extension.action.popupUrl}
          onFocusChanged={(focused) => {
            focusGuard.onPageFocusChanged(focused);
          }}
          onCreated={onBrowserViewCreated}
          onClosed={onBrowserViewClosed}
        />
      </ExtensionAction>,
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      targetElement!,
      {
        bOverlapHorizontal: true,
        bGrowToElementWidth: true,
        bForcePopup: true,
        bDisableMouseOverlay: true,
        bCreateHidden: false,
        bRetainOnHide: keepOpen,
        bNoFocusWhenShown: undefined,
        title,
        // @ts-expect-error extra prop added by patch
        shouldAllowBlurClose: () => {
          focusGuard.onMenuBlur();

          return false;
        },
      },
    ) as ContextMenu;
    overrideContextMenuCancel(popupContextMenuRef.current);
  }

  function onPointerDownCapture(): void {
    wasOpenOnPointerDownRef.current = popupContextMenuRef.current?.visible === true;
  }

  function onClick(clickEvent: MouseEvent): void {
    // The popup may already have been closed by the focus change of this click, so use the state from before it
    if (wasOpenOnPointerDownRef.current) {
      wasOpenOnPointerDownRef.current = false;
      closePopup();

      return;
    }

    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (KEEP_OPEN) {
      if (popupContextMenuRef.current) {
        popupContextMenuRef.current.Show();
      }
    } else {
      popupContextMenuRef.current = undefined;
      createPopupContextMenu(contextMenuWindowRef.current?.document.activeElement, clickEvent);
    }

    if (extension.action.popupUrl === undefined) {
      /** Only fire onClicked if there is no popup @see https://developer.chrome.com/docs/extensions/reference/api/action#event-onClicked */
      // extension.action.onClicked.emit();
      // TODO: fire onClicked event

      // Open context menu if no action popup is defined
      onContextMenu();
    }
  }

  function onContextMenu(): void {
    if (!contextMenuWindowRef.current) return;

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    showExtensionContextMenu(extension, contextMenuWindowRef.current.document.activeElement!);
  }

  return (
    <button
      type="button"
      className="extension-button"
      onPointerDownCapture={onPointerDownCapture}
      onClick={onClick}
      onContextMenu={onContextMenu}
      title={extension.name}
      ref={(el) => {
        buttonRef.current = el;
        if (el) {
          contextMenuWindowRef.current = el.ownerDocument.defaultView;
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
          if (KEEP_OPEN) {
            createPopupContextMenu(el);
          }
          setNodeRef(el);
        }
      }}
      style={style}
      {...attributes}
      {...listeners}
    >
      <img src={extension.action.iconUrl} alt={extension.name} />
    </button>
  );
}
