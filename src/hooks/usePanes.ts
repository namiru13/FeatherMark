import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { PaneItem, TabItem } from '../types';
import { generateId } from '../utils/id';
import { normalizePath } from '../utils/path';
import { getNextActiveTabId, getTabByIndex } from '../utils/tab';
import { MIN_PANE_WIDTH } from '../constants/layout';

/** 閉じたタブの履歴保持上限 */
const MAX_CLOSED_TABS_HISTORY = 10;

/**
 * 閉じたタブの復元用メタデータ
 * content（パース済みHTML）等の巨大データを除外してメモリ消費を極力抑える
 */
export interface ClosedTabMetadata {
  filePath: string;
  fileName: string;
  scrollTop?: number;
  isStandalone?: boolean;
}

interface ClosedTabEntry {
  metadata: ClosedTabMetadata;
  paneId: string;
}

export function usePanes() {
  const [panes, setPanes] = useState<PaneItem[]>([{ id: 'pane-1', tabs: [], activeTabId: null }]);
  const [activePaneId, setActivePaneId] = useState<string>('pane-1');
  const [closedTabsHistory, setClosedTabsHistory] = useState<ClosedTabEntry[]>([]);

  const panesContainerRef = useRef<HTMLElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(0);

  useEffect(() => {
    const updateWidth = () => {
      if (panesContainerRef.current) {
        setContainerWidth(panesContainerRef.current.clientWidth);
      } else if (typeof window !== 'undefined') {
        setContainerWidth(window.innerWidth);
      }
    };

    updateWidth();

    const el = panesContainerRef.current;
    let observer: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver((entries) => {
        for (const entry of entries) {
          if (entry.contentRect) {
            setContainerWidth(entry.contentRect.width);
          }
        }
      });
      observer.observe(el);
    }

    window.addEventListener('resize', updateWidth);

    return () => {
      if (observer) {
        observer.disconnect();
      }
      window.removeEventListener('resize', updateWidth);
    };
  }, []);

  const canSplit = useMemo(() => {
    const effectiveWidth =
      containerWidth > 0 ? containerWidth : typeof window !== 'undefined' ? window.innerWidth : 1200;
    return (panes.length + 1) * MIN_PANE_WIDTH <= effectiveWidth;
  }, [containerWidth, panes.length]);

  const [autoCloseEmptyPane, setAutoCloseEmptyPane] = useState<boolean>(() => {
    const saved = localStorage.getItem('markdown_auto_close_empty_pane');
    return saved === 'true';
  });

  const handleAutoCloseEmptyPaneChange = useCallback((value: boolean) => {
    setAutoCloseEmptyPane(value);
    localStorage.setItem('markdown_auto_close_empty_pane', String(value));
  }, []);

  const addTabToPane = useCallback((paneId: string, tab: TabItem) => {
    setPanes((prev) =>
      prev.map((pane) => {
        if (pane.id === paneId) {
          return {
            ...pane,
            tabs: [...pane.tabs, tab],
            activeTabId: tab.id,
          };
        }
        return pane;
      })
    );
  }, []);

  const handleSelectTab = useCallback((paneId: string, tabId: string) => {
    setPanes((prev) =>
      prev.map((pane) => {
        if (pane.id === paneId) {
          return { ...pane, activeTabId: tabId };
        }
        return pane;
      })
    );
    setActivePaneId(paneId);
  }, []);

  // ペインを閉じる（updater内での別setState呼び出しを回避）
  const handleClosePane = useCallback(
    (paneId: string) => {
      if (panes.length <= 1) return;
      const remaining = panes.filter((p) => p.id !== paneId);
      setPanes(remaining);
      if (activePaneId === paneId && remaining.length > 0) {
        setActivePaneId(remaining[remaining.length - 1].id);
      }
    },
    [panes, activePaneId]
  );

  // タブを閉じる
  const handleCloseTab = useCallback(
    (paneId: string, tabId: string) => {
      const currentPane = panes.find((p) => p.id === paneId);
      if (!currentPane) return;

      // 閉じるタブを履歴に保存（Diff仮想タブはオンデマンド復元不可のため除外）
      const closingTab = currentPane.tabs.find((t) => t.id === tabId);
      if (closingTab && !closingTab.isDiff && !closingTab.isGitDiff && closingTab.filePath) {
        const metadata: ClosedTabMetadata = {
          filePath: closingTab.filePath,
          fileName: closingTab.fileName,
          scrollTop: closingTab.scrollTop,
          isStandalone: closingTab.isStandalone,
        };
        setClosedTabsHistory((prev) => {
          const newHistory = [{ metadata, paneId }, ...prev];
          return newHistory.slice(0, MAX_CLOSED_TABS_HISTORY);
        });
      }

      const newTabs = currentPane.tabs.filter((t) => t.id !== tabId);

      if (newTabs.length === 0 && panes.length >= 2 && autoCloseEmptyPane) {
        handleClosePane(paneId);
        return;
      }

      setPanes((prev) =>
        prev.map((pane) => {
          if (pane.id === paneId) {
            const filtered = pane.tabs.filter((t) => t.id !== tabId);
            const newActiveTabId = getNextActiveTabId(pane.tabs, tabId, pane.activeTabId);
            return { ...pane, tabs: filtered, activeTabId: newActiveTabId };
          }
          return pane;
        })
      );
    },
    [panes, autoCloseEmptyPane, handleClosePane]
  );

  const handleCloseOtherTabs = useCallback((paneId: string, tabId: string) => {
    setPanes((prev) =>
      prev.map((pane) => {
        if (pane.id === paneId) {
          const targetTab = pane.tabs.find((t) => t.id === tabId);
          return {
            ...pane,
            tabs: targetTab ? [targetTab] : [],
            activeTabId: targetTab ? targetTab.id : null,
          };
        }
        return pane;
      })
    );
  }, []);

  const handleCloseTabsToRight = useCallback((paneId: string, tabId: string) => {
    setPanes((prev) =>
      prev.map((pane) => {
        if (pane.id === paneId) {
          const targetIndex = pane.tabs.findIndex((t) => t.id === tabId);
          if (targetIndex === -1) return pane;
          const remainingTabs = pane.tabs.slice(0, targetIndex + 1);
          let newActiveId = pane.activeTabId;
          if (!remainingTabs.some((t) => t.id === newActiveId)) {
            newActiveId = tabId;
          }
          return {
            ...pane,
            tabs: remainingTabs,
            activeTabId: newActiveId,
          };
        }
        return pane;
      })
    );
  }, []);

  const handleSplitPane = useCallback(
    (paneId: string) => {
      const effectiveWidth =
        containerWidth > 0 ? containerWidth : typeof window !== 'undefined' ? window.innerWidth : 1200;
      if ((panes.length + 1) * MIN_PANE_WIDTH > effectiveWidth) return;

      const currentPane = panes.find((p) => p.id === paneId);
      if (!currentPane) return;

      const newPaneId = `pane-${generateId()}`;
      const activeTab = currentPane.tabs.find((t) => t.id === currentPane.activeTabId);
      const newTabs: TabItem[] = [];
      let newActiveTabId: string | null = null;

      if (activeTab) {
        const clonedTab = { ...activeTab, id: generateId() };
        newTabs.push(clonedTab);
        newActiveTabId = clonedTab.id;
      }

      const paneIndex = panes.findIndex((p) => p.id === paneId);
      const newPanes = [...panes];
      newPanes.splice(paneIndex + 1, 0, {
        id: newPaneId,
        tabs: newTabs,
        activeTabId: newActiveTabId,
      });
      setPanes(newPanes);
      setActivePaneId(newPaneId);
    },
    [panes, containerWidth]
  );

  const handleMoveTab = useCallback(
    (sourcePaneId: string, tabId: string, targetPaneId: string, targetIndex?: number) => {
      if (sourcePaneId === targetPaneId) {
        if (targetIndex === undefined) return;
        setPanes((prev) =>
          prev.map((pane) => {
            if (pane.id === sourcePaneId) {
              const oldIndex = pane.tabs.findIndex((t) => t.id === tabId);
              if (oldIndex === -1 || oldIndex === targetIndex || targetIndex === oldIndex + 1) return pane;
              const newTabs = [...pane.tabs];
              const [movedTab] = newTabs.splice(oldIndex, 1);
              const insertIndex = targetIndex > oldIndex ? targetIndex - 1 : targetIndex;
              newTabs.splice(Math.max(0, Math.min(insertIndex, newTabs.length)), 0, movedTab);
              return { ...pane, tabs: newTabs };
            }
            return pane;
          })
        );
        return;
      }

      const sourcePane = panes.find((p) => p.id === sourcePaneId);
      const tabToMove = sourcePane?.tabs.find((t) => t.id === tabId);
      if (!tabToMove) return;

      const sourceNewTabs = sourcePane!.tabs.filter((t) => t.id !== tabId);

      if (sourceNewTabs.length === 0 && panes.length >= 2 && autoCloseEmptyPane) {
        setPanes((prev) => {
          let newPanes = prev.filter((p) => p.id !== sourcePaneId);
          newPanes = newPanes.map((p) => {
            if (p.id === targetPaneId) {
              const newTabs = [...p.tabs];
              const insertIdx =
                targetIndex !== undefined ? Math.max(0, Math.min(targetIndex, newTabs.length)) : newTabs.length;
              newTabs.splice(insertIdx, 0, tabToMove);
              return {
                ...p,
                tabs: newTabs,
                activeTabId: tabToMove.id,
              };
            }
            return p;
          });
          return newPanes;
        });
        setActivePaneId(targetPaneId);
        return;
      }

      setPanes((prev) => {
        let newPanes = prev.map((p) => {
          if (p.id === sourcePaneId) {
            const newTabs = p.tabs.filter((t) => t.id !== tabId);
            const newActiveTabId = getNextActiveTabId(p.tabs, tabId, p.activeTabId);
            return { ...p, tabs: newTabs, activeTabId: newActiveTabId };
          }
          return p;
        });

        newPanes = newPanes.map((p) => {
          if (p.id === targetPaneId) {
            const newTabs = [...p.tabs];
            const insertIdx =
              targetIndex !== undefined ? Math.max(0, Math.min(targetIndex, newTabs.length)) : newTabs.length;
            newTabs.splice(insertIdx, 0, tabToMove);
            return {
              ...p,
              tabs: newTabs,
              activeTabId: tabToMove.id,
            };
          }
          return p;
        });

        return newPanes;
      });
      setActivePaneId(targetPaneId);
    },
    [panes, autoCloseEmptyPane]
  );

  const splitPaneWithTab = useCallback(
    (sourcePaneId: string, tabId: string, afterPaneId: string) => {
      const effectiveWidth =
        containerWidth > 0 ? containerWidth : typeof window !== 'undefined' ? window.innerWidth : 1200;
      if ((panes.length + 1) * MIN_PANE_WIDTH > effectiveWidth) return;

      const sourcePane = panes.find((p) => p.id === sourcePaneId);
      const tabToMove = sourcePane?.tabs.find((t) => t.id === tabId);
      if (!tabToMove) return;

      const newPaneId = `pane-${generateId()}`;
      const afterIndex = panes.findIndex((p) => p.id === afterPaneId);
      if (afterIndex === -1) return;

      const sourceRemainingTabs = sourcePane!.tabs.filter((t) => t.id !== tabId);

      if (sourceRemainingTabs.length === 0 && panes.length >= 2 && autoCloseEmptyPane) {
        setPanes((prev) => {
          const filtered = prev.filter((p) => p.id !== sourcePaneId);
          const newIdx = filtered.findIndex((p) => p.id === afterPaneId);
          const insertPos = newIdx !== -1 ? newIdx + 1 : filtered.length;
          filtered.splice(insertPos, 0, {
            id: newPaneId,
            tabs: [tabToMove],
            activeTabId: tabToMove.id,
          });
          return filtered;
        });
        setActivePaneId(newPaneId);
        return;
      }

      setPanes((prev) => {
        const updated = prev.map((p) => {
          if (p.id === sourcePaneId) {
            const remaining = p.tabs.filter((t) => t.id !== tabId);
            const nextActiveInSource = getNextActiveTabId(p.tabs, tabId, p.activeTabId);
            return { ...p, tabs: remaining, activeTabId: nextActiveInSource };
          }
          return p;
        });
        const currentAfterIdx = updated.findIndex((p) => p.id === afterPaneId);
        const insertPos = currentAfterIdx !== -1 ? currentAfterIdx + 1 : updated.length;
        updated.splice(insertPos, 0, {
          id: newPaneId,
          tabs: [tabToMove],
          activeTabId: tabToMove.id,
        });
        return updated;
      });
      setActivePaneId(newPaneId);
    },
    [panes, containerWidth, autoCloseEmptyPane]
  );

  const moveActiveTabToPane = useCallback(
    (direction: 'left' | 'right') => {
      const currentPaneIndex = panes.findIndex((p) => p.id === activePaneId);
      if (currentPaneIndex === -1) return;
      const currentPane = panes[currentPaneIndex];
      if (!currentPane.activeTabId) return;

      const activeTabId = currentPane.activeTabId;

      if (direction === 'right') {
        if (currentPaneIndex < panes.length - 1) {
          const targetPaneId = panes[currentPaneIndex + 1].id;
          handleMoveTab(activePaneId, activeTabId, targetPaneId);
        } else if (canSplit) {
          splitPaneWithTab(activePaneId, activeTabId, activePaneId);
        }
      } else if (direction === 'left') {
        if (currentPaneIndex > 0) {
          const targetPaneId = panes[currentPaneIndex - 1].id;
          handleMoveTab(activePaneId, activeTabId, targetPaneId);
        }
      }
    },
    [panes, activePaneId, canSplit, handleMoveTab, splitPaneWithTab]
  );

  const goToNextTab = useCallback(() => {
    const pane = panes.find((p) => p.id === activePaneId);
    if (!pane || pane.tabs.length <= 1) return;
    const currentIndex = pane.tabs.findIndex((t) => t.id === pane.activeTabId);
    const nextIndex = (currentIndex + 1) % pane.tabs.length;
    handleSelectTab(activePaneId, pane.tabs[nextIndex].id);
  }, [panes, activePaneId, handleSelectTab]);

  const goToPrevTab = useCallback(() => {
    const pane = panes.find((p) => p.id === activePaneId);
    if (!pane || pane.tabs.length <= 1) return;
    const currentIndex = pane.tabs.findIndex((t) => t.id === pane.activeTabId);
    const prevIndex = (currentIndex - 1 + pane.tabs.length) % pane.tabs.length;
    handleSelectTab(activePaneId, pane.tabs[prevIndex].id);
  }, [panes, activePaneId, handleSelectTab]);

  const goToNthTab = useCallback(
    (n: number) => {
      const pane = panes.find((p) => p.id === activePaneId);
      if (!pane) return;
      const targetTab = getTabByIndex(pane.tabs, n);
      if (targetTab) {
        handleSelectTab(activePaneId, targetTab.id);
      }
    },
    [panes, activePaneId, handleSelectTab]
  );

  const closeActiveTab = useCallback(() => {
    const pane = panes.find((p) => p.id === activePaneId);
    if (!pane || !pane.activeTabId) return;
    handleCloseTab(activePaneId, pane.activeTabId);
  }, [panes, activePaneId, handleCloseTab]);

  /** 最後に閉じたタブを復元（メタデータからオンデマンドで内容を再取得して復元） */
  const handleReopenClosedTab = useCallback(async () => {
    if (closedTabsHistory.length === 0) return;
    const [lastClosed, ...rest] = closedTabsHistory;
    setClosedTabsHistory(rest);

    const targetPaneId = panes.find((p) => p.id === lastClosed.paneId)
      ? lastClosed.paneId
      : activePaneId;

    const meta = lastClosed.metadata;
    if (!meta.filePath) return;

    let content = '';
    try {
      const [, text] = await invoke<[string, string]>('read_md_file', { path: meta.filePath });
      content = text;
    } catch (err) {
      console.error('閉じたタブのファイル再読込に失敗しました:', err);
      return;
    }

    const restoredTab: TabItem = {
      id: generateId(),
      filePath: meta.filePath,
      fileName: meta.fileName,
      content,
      scrollTop: meta.scrollTop,
      isStandalone: meta.isStandalone,
    };

    addTabToPane(targetPaneId, restoredTab);
    setActivePaneId(targetPaneId);
  }, [closedTabsHistory, panes, activePaneId, addTabToPane]);

  // タブのスクロール位置を保存（セッション復元用）
  const updateTabScrollTop = useCallback((paneId: string, tabId: string, scrollTop: number) => {
    setPanes((prev) =>
      prev.map((pane) => {
        if (pane.id !== paneId) return pane;
        const target = pane.tabs.find((t) => t.id === tabId);
        if (!target || target.scrollTop === scrollTop) return pane;
        return {
          ...pane,
          tabs: pane.tabs.map((t) => (t.id === tabId ? { ...t, scrollTop } : t)),
        };
      })
    );
  }, []);

  const reloadTabContent = useCallback((targetFilePath: string, newContent: string) => {
    const normTarget = normalizePath(targetFilePath);
    setPanes((prev) =>
      prev.map((pane) => ({
        ...pane,
        tabs: pane.tabs.map((tab) => {
          if (tab.isDiff || tab.isGitDiff) return tab;
          const normTabPath = normalizePath(tab.filePath);
          if (normTabPath === normTarget) {
            return { ...tab, content: newContent };
          }
          return tab;
        }),
      }))
    );
  }, []);

  const activePane = panes.find((p) => p.id === activePaneId);
  const activeTab = activePane?.tabs.find((t) => t.id === activePane.activeTabId);

  return {
    panes,
    setPanes,
    panesContainerRef,
    containerWidth,
    canSplit,
    activePaneId,
    setActivePaneId,
    activePane,
    activeTab,
    autoCloseEmptyPane,
    handleAutoCloseEmptyPaneChange,
    addTabToPane,
    handleSelectTab,
    handleClosePane,
    handleCloseTab,
    handleCloseOtherTabs,
    handleCloseTabsToRight,
    handleSplitPane,
    splitPaneWithTab,
    handleMoveTab,
    moveActiveTabToPane,
    handleReopenClosedTab,
    goToNextTab,
    goToPrevTab,
    goToNthTab,
    closeActiveTab,
    updateTabScrollTop,
    reloadTabContent,
  };
}
