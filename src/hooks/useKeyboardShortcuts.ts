import { useEffect, useCallback } from 'react';

export interface ShortcutActions {
  closeActiveTab: () => void;
  nextTab: () => void;
  prevTab: () => void;
  goToTab: (index: number) => void;
  openFile: () => void;
  reopenClosedTab: () => void;
  moveTabRight?: () => void;
  moveTabLeft?: () => void;
  toggleSidebar: () => void;
  openQuickOpen?: () => void;
  closeQuickOpen?: () => void;
  printDocument: () => void;
  openSettings: () => void;
  toggleFullscreen: () => void;
  openSearch?: () => void;
  closeSearch?: () => void;
  exitFullscreen: () => void;
}

interface UseKeyboardShortcutsOptions {
  actions: ShortcutActions;
  isSettingsOpen: boolean;
  isSearchOpen?: boolean;
  isQuickOpenOpen?: boolean;
  /** Diff/Gitモーダルやコンテキストメニュー等、Escapeで全画面解除を抑止すべきUIが開いているか */
  isOtherModalOpen?: boolean;
}

export function useKeyboardShortcuts({
  actions,
  isSettingsOpen,
  isSearchOpen,
  isQuickOpenOpen,
  isOtherModalOpen,
}: UseKeyboardShortcutsOptions) {
  const handleKeyDown = useCallback(
    async (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      const shift = e.shiftKey;
      const alt = e.altKey;
      const key = e.key.toLowerCase();

      // --- Ctrl+Alt+→: アクティブタブを右のペインへ移動 ---
      if (ctrl && alt && !shift && (key === 'arrowright' || e.code === 'ArrowRight')) {
        e.preventDefault();
        actions.moveTabRight?.();
        return;
      }

      // --- Ctrl+Alt+←: アクティブタブを左のペインへ移動 ---
      if (ctrl && alt && !shift && (key === 'arrowleft' || e.code === 'ArrowLeft')) {
        e.preventDefault();
        actions.moveTabLeft?.();
        return;
      }

      // --- Alt併用時は通常Ctrlショートカットを発火させない（AltGr誤爆防止） ---
      if (ctrl && !alt) {
        if (!shift && key === 'f') {
          e.preventDefault();
          actions.openSearch?.();
          return;
        }
        if (!shift && key === 'w') {
          e.preventDefault();
          actions.closeActiveTab();
          return;
        }
        if (shift && key === 't') {
          e.preventDefault();
          actions.reopenClosedTab();
          return;
        }
        if (shift && key === 'tab') {
          e.preventDefault();
          actions.prevTab();
          return;
        }
        if (!shift && key === 'tab') {
          e.preventDefault();
          actions.nextTab();
          return;
        }
        if (!shift && key >= '1' && key <= '9') {
          e.preventDefault();
          actions.goToTab(parseInt(key, 10));
          return;
        }
        if (!shift && key === 'o') {
          e.preventDefault();
          actions.openFile();
          return;
        }
        if (!shift && key === 'b') {
          e.preventDefault();
          actions.toggleSidebar();
          return;
        }
        if (shift && key === 'p') {
          e.preventDefault();
          actions.printDocument();
          return;
        }
        if (!shift && key === 'p') {
          e.preventDefault();
          actions.openQuickOpen?.();
          return;
        }
        if (!shift && key === ',') {
          e.preventDefault();
          actions.openSettings();
          return;
        }
      }

      // --- F11: 全画面切り替え ---
      if (e.key === 'F11') {
        e.preventDefault();
        actions.toggleFullscreen();
        return;
      }

      // --- Escape: クイックオープン / 検索バーを閉じる / 全画面解除 ---
      if (e.key === 'Escape') {
        if (isQuickOpenOpen && actions.closeQuickOpen) {
          actions.closeQuickOpen();
          return;
        }
        if (isSearchOpen && actions.closeSearch) {
          actions.closeSearch();
          return;
        }
        if (!isSettingsOpen && !isOtherModalOpen) {
          actions.exitFullscreen();
          return;
        }
      }
    },
    [actions, isSettingsOpen, isSearchOpen, isQuickOpenOpen, isOtherModalOpen]
  );

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [handleKeyDown]);
}
