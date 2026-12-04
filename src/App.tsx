import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import 'github-markdown-css/github-markdown.css';
import './App.css';
import { Sidebar } from './components/sidebar';
import { SettingsModal, QuickOpenModal, DiffSelectModal, GitCommitSelectModal } from './components/modals';
import { MarkdownPane } from './components/pane';
import { ContextMenu, ErrorBanner, DragOverlay } from './components/common';
import { Toolbar } from './components/toolbar';
import {
  WorkspaceProvider,
  useWorkspaceContext,
  PaneProvider,
  usePaneContext,
  UIProvider,
  useUIContext,
} from './contexts';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useActiveFileWatcher } from './hooks/useActiveFileWatcher';
import { useToc } from './hooks/useToc';
import { useLinkNavigation } from './hooks/useLinkNavigation';
import { useFileOperations } from './hooks/useFileOperations';
import { useCustomApps } from './hooks/useCustomApps';
import { useWindowTitle } from './hooks/useWindowTitle';
import { useAppContextMenu } from './hooks/useAppContextMenu';
import { useDiff } from './hooks/useDiff';
import { useSession } from './hooks/useSession';
import { useRecentItems } from './hooks/useRecentItems';
import type { RecentItem } from './types';
import { extractMarkdownPathFromArgs } from './utils/path';

function AppContent() {
  const [error, setError] = useState('');

  const {
    folderPath,
    folderName,
    setFolderPath,
    setFolderName,
    rootEntries,
    loadDirectory,
    handleOpenFolder,
    registerOnError,
    registerOnFolderLoaded,
  } = useWorkspaceContext();

  const {
    panes,
    setPanes,
    panesContainerRef,
    activePaneId,
    setActivePaneId,
    activeTab,
    autoCloseEmptyPane,
    handleAutoCloseEmptyPaneChange,
    addTabToPane,
    handleSelectTab,
    handleCloseTab,
    handleCloseOtherTabs,
    handleCloseTabsToRight,
    handleReopenClosedTab,
    moveActiveTabToPane,
    goToNextTab,
    goToPrevTab,
    goToNthTab,
    closeActiveTab,
    reloadTabContent,
  } = usePaneContext();

  const {
    isSidebarOpen,
    setIsSidebarOpen,
    toggleSidebar,
    themeMode,
    effectiveTheme,
    handleThemeChange,
    isSettingsOpen,
    setIsSettingsOpen,
    toggleFullscreen,
    exitFullscreen,
    searchPaneId,
    handleOpenSearch,
    handleCloseSearch,
    isQuickOpenOpen,
    handleOpenQuickOpen,
    handleCloseQuickOpen,
  } = useUIContext();

  const {
    restoreSessionOnStartup,
    handleRestoreSessionSettingChange,
    restoreSession,
  } = useSession({
    folderPath,
    folderName,
    panes,
    activePaneId,
    isSidebarOpen,
    setFolderPath,
    setFolderName,
    setIsSidebarOpen,
    setPanes,
    setActivePaneId,
    loadDirectory,
    onError: setError,
  });

  useEffect(() => {
    registerOnError(setError);
  }, [registerOnError]);

  const {
    recentItems,
    addRecentItem,
    removeRecentItem,
    clearRecentItems,
  } = useRecentItems();

  useEffect(() => {
    registerOnFolderLoaded((path, name) => {
      addRecentItem({ path, name, isDir: true });
    });
  }, [registerOnFolderLoaded, addRecentItem]);

  const { customApps, handleCustomAppsChange } = useCustomApps();

  const {
    isDiffModalOpen,
    diffModalInitialPath,
    handleOpenDiffModal,
    handleCloseDiffModal,
    handleCompareDiff,
    handleCompareGitDiff,
    isGitCommitModalOpen,
    gitCommitModalFilePath,
    handleOpenGitCommitModal,
    handleCloseGitCommitModal,
  } = useDiff({
    activePaneId,
    addTabToPane,
    onError: setError,
  });

  useActiveFileWatcher({
    panes,
    reloadTabContent,
  });

  const { tocItems, activeHeadingId, handleSelectHeading } = useToc({
    activeContent: activeTab?.content,
    activePaneId,
  });

  const handlePrintDocument = useCallback(() => {
    if (!activeTab) return;
    setTimeout(() => {
      window.print();
    }, 50);
  }, [activeTab]);

  const {
    contextMenu,
    closeContextMenu,
    handleContextMenuFile,
    handleContextMenuTab,
    handleContextMenuPane,
  } = useAppContextMenu({
    customApps,
    folderPath,
    handleCloseTab,
    handleCloseOtherTabs,
    handleCloseTabsToRight,
    handlePrintDocument,
    onOpenDiff: handleOpenDiffModal,
    onCompareGit: handleCompareGitDiff,
    onOpenGitCommitModal: handleOpenGitCommitModal,
    onError: setError,
  });

  useWindowTitle({
    activeTab,
    folderName,
    folderPath,
  });

  const handleSelectFileRef = useRef<
    (
      path: string,
      initialHash?: string | null,
      targetPaneId?: string,
      forceNew?: boolean
    ) => Promise<void>
  >(async () => {});

  const handleSelectFileProxy = useCallback(
    async (
      path: string,
      initialHash?: string | null,
      targetPaneId?: string,
      forceNew?: boolean
    ) => {
      await handleSelectFileRef.current(path, initialHash, targetPaneId, forceNew);
    },
    []
  );

  const { scrollToAnchor, handleLinkClick } = useLinkNavigation({
    panes,
    folderPath,
    onSelectFile: handleSelectFileProxy,
    onError: setError,
  });

  const {
    isDragging,
    handleSelectFile,
    handleDropFile,
    handleQuickOpenFile,
    handleOpenFile,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    allOpenTabs,
  } = useFileOperations({
    panes,
    activePaneId,
    setActivePaneId,
    addTabToPane,
    handleSelectTab,
    folderPath,
    setFolderPath,
    setFolderName,
    setIsSidebarOpen,
    loadDirectory,
    scrollToAnchor,
    onError: setError,
    onAddRecentItem: addRecentItem,
  });

  useEffect(() => {
    handleSelectFileRef.current = handleSelectFile;
  }, [handleSelectFile]);

  const handleSelectRecent = useCallback(
    async (item: RecentItem) => {
      if (item.isDir) {
        setFolderPath(item.path);
        setFolderName(item.name);
        setIsSidebarOpen(true);
        await loadDirectory(item.path);
      } else {
        await handleSelectFile(item.path, null, undefined, true);
      }
    },
    [handleSelectFile, loadDirectory, setFolderName, setFolderPath, setIsSidebarOpen]
  );

  // 初期起動時のセッション復元 & CLI引数処理（設定変更時の再実行およびStrictModeでのCLI欠落を防止）
  const hasInitializedRef = useRef(false);
  const isMountedRef = useRef(true);
  const restoreSessionRef = useRef(restoreSession);
  useEffect(() => {
    restoreSessionRef.current = restoreSession;
  }, [restoreSession]);

  useEffect(() => {
    isMountedRef.current = true;

    if (!hasInitializedRef.current) {
      hasInitializedRef.current = true;

      const initApp = async () => {
        let cliFilePath: string | null = null;
        try {
          const args = await invoke<string[]>('get_cli_args');
          cliFilePath = extractMarkdownPathFromArgs(args);
        } catch (e) {
          console.warn('Failed to get CLI args:', e);
        }

        await restoreSessionRef.current();

        if (cliFilePath && isMountedRef.current) {
          await handleSelectFileRef.current(cliFilePath, null, undefined, true);
        }
      };

      void initApp();
    }

    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // シングルインスタンスイベント受信
  useEffect(() => {
    let unlisten: (() => void) | undefined;

    const setupListener = async () => {
      try {
        unlisten = await listen<string[]>('open-file-from-cli', async (event) => {
          const filePath = extractMarkdownPathFromArgs(event.payload || []);
          if (filePath) {
            await handleSelectFileRef.current(filePath, null, undefined, true);
          }
        });
      } catch (e) {
        console.warn('Failed to listen to open-file-from-cli:', e);
      }
    };

    setupListener();

    return () => {
      unlisten?.();
    };
  }, []);

  const shortcutActions = useMemo(
    () => ({
      closeActiveTab,
      nextTab: goToNextTab,
      prevTab: goToPrevTab,
      goToTab: goToNthTab,
      openFile: handleOpenFile,
      reopenClosedTab: handleReopenClosedTab,
      moveTabRight: () => moveActiveTabToPane('right'),
      moveTabLeft: () => moveActiveTabToPane('left'),
      toggleSidebar,
      openQuickOpen: handleOpenQuickOpen,
      closeQuickOpen: handleCloseQuickOpen,
      printDocument: handlePrintDocument,
      openSettings: () => setIsSettingsOpen(true),
      toggleFullscreen,
      exitFullscreen,
      openSearch: handleOpenSearch,
      closeSearch: handleCloseSearch,
    }),
    [
      closeActiveTab,
      goToNextTab,
      goToPrevTab,
      goToNthTab,
      handleOpenFile,
      handleReopenClosedTab,
      moveActiveTabToPane,
      toggleSidebar,
      handleOpenQuickOpen,
      handleCloseQuickOpen,
      handlePrintDocument,
      setIsSettingsOpen,
      toggleFullscreen,
      exitFullscreen,
      handleOpenSearch,
      handleCloseSearch,
    ]
  );

  useKeyboardShortcuts({
    actions: shortcutActions,
    isSettingsOpen,
    isSearchOpen: Boolean(searchPaneId),
    isQuickOpenOpen,
    isOtherModalOpen: isDiffModalOpen || isGitCommitModalOpen || contextMenu.isOpen,
  });

  return (
    <div
      className="container"
      data-theme={effectiveTheme}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <Toolbar
        onOpenFile={handleOpenFile}
        onOpenDiff={handleOpenDiffModal}
        onPrint={handlePrintDocument}
      />

      <ErrorBanner error={error} onClose={() => setError('')} />

      <div className="main-layout">
        {isSidebarOpen && (
          <Sidebar
            onSelectFile={(path, forceNew) => handleSelectFile(path, null, undefined, forceNew)}
            tocItems={tocItems}
            activeHeadingId={activeHeadingId}
            onSelectHeading={handleSelectHeading}
            onContextMenuFile={handleContextMenuFile}
          />
        )}

        <main ref={panesContainerRef} className="content-area panes-container">
          {panes.map((pane, idx) => (
            <MarkdownPane
              key={pane.id}
              pane={pane}
              isFirstPane={idx === 0}
              onLinkClick={handleLinkClick}
              onDropFile={handleDropFile}
              onContextMenuTab={handleContextMenuTab}
              onContextMenuPane={handleContextMenuPane}
              onOpenFile={handleOpenFile}
              onOpenFolder={handleOpenFolder}
              onQuickOpen={handleOpenQuickOpen}
              onSelectRecent={handleSelectRecent}
              recentItems={recentItems}
              onClearRecent={clearRecentItems}
              onRemoveRecent={removeRecentItem}
            />
          ))}
        </main>
      </div>

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        themeMode={themeMode}
        onThemeChange={handleThemeChange}
        autoCloseEmptyPane={autoCloseEmptyPane}
        onAutoCloseEmptyPaneChange={handleAutoCloseEmptyPaneChange}
        restoreSessionOnStartup={restoreSessionOnStartup}
        onRestoreSessionOnStartupChange={handleRestoreSessionSettingChange}
        customApps={customApps}
        onCustomAppsChange={handleCustomAppsChange}
      />

      {isQuickOpenOpen && (
        <QuickOpenModal
          isOpen={isQuickOpenOpen}
          onClose={handleCloseQuickOpen}
          onSelectFile={handleQuickOpenFile}
          folderPath={folderPath}
          folderName={folderName}
          openTabs={allOpenTabs}
        />
      )}

      {isDiffModalOpen && (
        <DiffSelectModal
          isOpen={isDiffModalOpen}
          onClose={handleCloseDiffModal}
          onCompare={handleCompareDiff}
          onCompareGit={handleCompareGitDiff}
          onOpenGitCommitModal={handleOpenGitCommitModal}
          folderPath={folderPath}
          folderName={folderName}
          openTabs={allOpenTabs}
          workspaceFiles={rootEntries.filter((e) => e.is_markdown)}
          currentFilePath={diffModalInitialPath || activeTab?.filePath || null}
        />
      )}

      {isGitCommitModalOpen && gitCommitModalFilePath && (
        <GitCommitSelectModal
          isOpen={isGitCommitModalOpen}
          onClose={handleCloseGitCommitModal}
          filePath={gitCommitModalFilePath}
          onSelectCommit={(commit) => handleCompareGitDiff(gitCommitModalFilePath, commit.short_hash)}
        />
      )}

      <ContextMenu state={contextMenu} onClose={closeContextMenu} />
      <DragOverlay isDragging={isDragging} />
    </div>
  );
}

function App() {
  return (
    <WorkspaceProvider>
      <PaneProvider>
        <UIProvider>
          <AppContent />
        </UIProvider>
      </PaneProvider>
    </WorkspaceProvider>
  );
}

export default App;
