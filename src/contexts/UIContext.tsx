import React, { createContext, useContext, useEffect, useMemo } from 'react';
import { useSidebar } from '../hooks/useSidebar';
import { useTheme } from '../hooks/useTheme';
import { useFullscreen } from '../hooks/useFullscreen';
import { useSearch } from '../hooks/useSearch';
import { useQuickOpen } from '../hooks/useQuickOpen';
import { usePaneContext } from './PaneContext';
import { useWorkspaceContext } from './WorkspaceContext';

export interface UIContextValue {
  // Sidebar
  isSidebarOpen: boolean;
  setIsSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  sidebarView: ReturnType<typeof useSidebar>['sidebarView'];
  setSidebarView: ReturnType<typeof useSidebar>['setSidebarView'];
  handleToggleExplorer: () => void;
  handleToggleToc: () => void;
  toggleSidebar: () => void;
  closeSidebar: () => void;
  openSidebar: () => void;

  // Theme & Settings
  themeMode: ReturnType<typeof useTheme>['themeMode'];
  effectiveTheme: ReturnType<typeof useTheme>['effectiveTheme'];
  handleThemeChange: ReturnType<typeof useTheme>['handleThemeChange'];
  isSettingsOpen: boolean;
  setIsSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>;

  // Fullscreen
  isFullscreen: boolean;
  toggleFullscreen: () => void;
  exitFullscreen: () => void;

  // Search
  searchPaneId: string | null;
  setSearchPaneId: React.Dispatch<React.SetStateAction<string | null>>;
  handleOpenSearch: () => void;
  handleCloseSearch: () => void;

  // Quick Open
  isQuickOpenOpen: boolean;
  handleOpenQuickOpen: () => void;
  handleCloseQuickOpen: () => void;
}

const UIContext = createContext<UIContextValue | null>(null);

export interface UIProviderProps {
  children: React.ReactNode;
}

export function UIProvider({ children }: UIProviderProps) {
  const { activePaneId } = usePaneContext();
  const { registerOnFolderOpened } = useWorkspaceContext();

  const sidebar = useSidebar();
  const theme = useTheme();
  const fullscreen = useFullscreen();
  const search = useSearch({ activePaneId });
  const quickOpen = useQuickOpen();

  useEffect(() => {
    registerOnFolderOpened(sidebar.openSidebar);
  }, [registerOnFolderOpened, sidebar.openSidebar]);

  const value = useMemo<UIContextValue>(
    () => ({
      isSidebarOpen: sidebar.isSidebarOpen,
      setIsSidebarOpen: sidebar.setIsSidebarOpen,
      sidebarView: sidebar.sidebarView,
      setSidebarView: sidebar.setSidebarView,
      handleToggleExplorer: sidebar.handleToggleExplorer,
      handleToggleToc: sidebar.handleToggleToc,
      toggleSidebar: sidebar.toggleSidebar,
      closeSidebar: sidebar.closeSidebar,
      openSidebar: sidebar.openSidebar,
      themeMode: theme.themeMode,
      effectiveTheme: theme.effectiveTheme,
      handleThemeChange: theme.handleThemeChange,
      isSettingsOpen: theme.isSettingsOpen,
      setIsSettingsOpen: theme.setIsSettingsOpen,
      isFullscreen: fullscreen.isFullscreen,
      toggleFullscreen: fullscreen.toggleFullscreen,
      exitFullscreen: fullscreen.exitFullscreen,
      searchPaneId: search.searchPaneId,
      setSearchPaneId: search.setSearchPaneId,
      handleOpenSearch: search.handleOpenSearch,
      handleCloseSearch: search.handleCloseSearch,
      isQuickOpenOpen: quickOpen.isQuickOpenOpen,
      handleOpenQuickOpen: quickOpen.handleOpenQuickOpen,
      handleCloseQuickOpen: quickOpen.handleCloseQuickOpen,
    }),
    [
      sidebar.isSidebarOpen,
      sidebar.setIsSidebarOpen,
      sidebar.sidebarView,
      sidebar.setSidebarView,
      sidebar.handleToggleExplorer,
      sidebar.handleToggleToc,
      sidebar.toggleSidebar,
      sidebar.closeSidebar,
      sidebar.openSidebar,
      theme.themeMode,
      theme.effectiveTheme,
      theme.handleThemeChange,
      theme.isSettingsOpen,
      theme.setIsSettingsOpen,
      fullscreen.isFullscreen,
      fullscreen.toggleFullscreen,
      fullscreen.exitFullscreen,
      search.searchPaneId,
      search.setSearchPaneId,
      search.handleOpenSearch,
      search.handleCloseSearch,
      quickOpen.isQuickOpenOpen,
      quickOpen.handleOpenQuickOpen,
      quickOpen.handleCloseQuickOpen,
    ]
  );

  return <UIContext.Provider value={value}>{children}</UIContext.Provider>;
}

export function useUIContext(): UIContextValue {
  const ctx = useContext(UIContext);
  if (!ctx) {
    throw new Error('useUIContext must be used within UIProvider');
  }
  return ctx;
}
