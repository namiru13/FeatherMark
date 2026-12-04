import React, { createContext, useContext, useRef, useCallback, useEffect, useMemo } from 'react';
import type { FileEntry } from '../types';
import { useWorkspace } from '../hooks/useWorkspace';

export interface WorkspaceContextValue {
  folderPath: string | null;
  folderName: string | null;
  setFolderPath: React.Dispatch<React.SetStateAction<string | null>>;
  setFolderName: React.Dispatch<React.SetStateAction<string | null>>;
  rootEntries: FileEntry[];
  isLoadingRoot: boolean;
  loadDirectory: (path: string) => Promise<void>;
  handleOpenFolder: () => Promise<void>;
  handleRefreshFolder: () => Promise<void>;
  registerOnError: (cb: (msg: string) => void) => void;
  registerOnFolderOpened: (cb: () => void) => void;
  registerOnFolderLoaded: (cb: (path: string, name: string) => void) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export interface WorkspaceProviderProps {
  children: React.ReactNode;
  onError?: (msg: string) => void;
  onFolderOpened?: () => void;
  onFolderLoaded?: (path: string, name: string) => void;
}

export function WorkspaceProvider({
  children,
  onError,
  onFolderOpened,
  onFolderLoaded,
}: WorkspaceProviderProps) {
  const onErrorRef = useRef<((msg: string) => void) | undefined>(onError);
  const onFolderOpenedRef = useRef<(() => void) | undefined>(onFolderOpened);
  const onFolderLoadedRef = useRef<((path: string, name: string) => void) | undefined>(onFolderLoaded);

  useEffect(() => {
    if (onError !== undefined) onErrorRef.current = onError;
    if (onFolderOpened !== undefined) onFolderOpenedRef.current = onFolderOpened;
    if (onFolderLoaded !== undefined) onFolderLoadedRef.current = onFolderLoaded;
  }, [onError, onFolderOpened, onFolderLoaded]);

  const registerOnError = useCallback((cb: (msg: string) => void) => {
    onErrorRef.current = cb;
  }, []);

  const registerOnFolderOpened = useCallback((cb: () => void) => {
    onFolderOpenedRef.current = cb;
  }, []);

  const registerOnFolderLoaded = useCallback((cb: (path: string, name: string) => void) => {
    onFolderLoadedRef.current = cb;
  }, []);

  const handleError = useCallback((msg: string) => onErrorRef.current?.(msg), []);
  const handleFolderOpened = useCallback(() => onFolderOpenedRef.current?.(), []);
  const handleFolderLoaded = useCallback(
    (path: string, name: string) => onFolderLoadedRef.current?.(path, name),
    []
  );

  const workspace = useWorkspace({
    onError: handleError,
    onFolderOpened: handleFolderOpened,
    onFolderLoaded: handleFolderLoaded,
  });

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      folderPath: workspace.folderPath,
      folderName: workspace.folderName,
      setFolderPath: workspace.setFolderPath,
      setFolderName: workspace.setFolderName,
      rootEntries: workspace.rootEntries,
      isLoadingRoot: workspace.isLoadingRoot,
      loadDirectory: workspace.loadDirectory,
      handleOpenFolder: workspace.handleOpenFolder,
      handleRefreshFolder: workspace.handleRefreshFolder,
      registerOnError,
      registerOnFolderOpened,
      registerOnFolderLoaded,
    }),
    [
      workspace.folderPath,
      workspace.folderName,
      workspace.setFolderPath,
      workspace.setFolderName,
      workspace.rootEntries,
      workspace.isLoadingRoot,
      workspace.loadDirectory,
      workspace.handleOpenFolder,
      workspace.handleRefreshFolder,
      registerOnError,
      registerOnFolderOpened,
      registerOnFolderLoaded,
    ]
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspaceContext(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspaceContext must be used within WorkspaceProvider');
  }
  return ctx;
}
