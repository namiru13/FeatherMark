import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { openWithDefaultSize } from '../utils/dialog';
import type { PaneItem, TabItem } from '../types';
import { generateId } from '../utils/id';
import { findTabByPath } from '../utils/tab';
import {
  isMarkdownFile,
  getParentDirPath,
  getPathBaseName,
  isSubpathOf,
  normalizePath,
} from '../utils/path';
import { isDraggingTab } from '../utils/dragState';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

interface UseFileOperationsOptions {
  panes: PaneItem[];
  activePaneId: string;
  setActivePaneId: (id: string) => void;
  addTabToPane: (paneId: string, tab: TabItem) => void;
  handleSelectTab: (paneId: string, tabId: string) => void;
  folderPath: string | null;
  setFolderPath: (path: string) => void;
  setFolderName: (name: string) => void;
  setIsSidebarOpen: (isOpen: boolean) => void;
  loadDirectory: (path: string) => Promise<void>;
  scrollToAnchor: (hash: string, paneId?: string) => void;
  onError?: (msg: string) => void;
  onAddRecentItem?: (item: { path: string; name: string; isDir: boolean }) => void;
}

export function useFileOperations({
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
  onError,
  onAddRecentItem,
}: UseFileOperationsOptions) {
  const [isDragging, setIsDragging] = useState(false);

  // ファイルを選択して指定ペインに表示
  const handleSelectFile = useCallback(
    async (
      path: string,
      initialHash?: string | null,
      targetPaneId?: string,
      forceNew?: boolean,
      isStandalone?: boolean
    ) => {
      const targetId = targetPaneId || activePaneId;
      const targetPane = panes.find((p) => p.id === targetId);

      if (!forceNew && targetPane) {
        const normPath = normalizePath(path);
        const existingTab = targetPane.tabs.find(
          (t) => !t.isDiff && !t.isGitDiff && normalizePath(t.filePath) === normPath
        );

        if (existingTab) {
          handleSelectTab(targetId, existingTab.id);
          setActivePaneId(targetId);

          if (initialHash) {
            setTimeout(() => {
              scrollToAnchor(initialHash, targetId);
            }, 100);
          }
          return;
        }
      }

      try {
        const [filePath, text] = await invoke<[string, string]>('read_md_file', { path });
        const filename = getPathBaseName(filePath) || 'Untitled';

        const newTab: TabItem = {
          id: generateId(),
          filePath,
          fileName: filename,
          content: text,
          isStandalone,
        };

        addTabToPane(targetId, newTab);
        setActivePaneId(targetId);
        onAddRecentItem?.({ path: filePath, name: filename, isDir: false });

        if (initialHash) {
          setTimeout(() => {
            scrollToAnchor(initialHash, targetId);
          }, 100);
        }
      } catch (err: unknown) {
        onError?.(typeof err === 'string' ? err : 'ファイルの読み込みに失敗しました。');
      }
    },
    [activePaneId, addTabToPane, handleSelectTab, panes, scrollToAnchor, setActivePaneId, onError, onAddRecentItem]
  );

  // Tauri v2 ネイティブファイルドラッグ＆ドロップイベント（実ファイルパスを取得可能）
  const handleSelectFileRef = useRef(handleSelectFile);
  useEffect(() => {
    handleSelectFileRef.current = handleSelectFile;
  }, [handleSelectFile]);

  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    if (!isTauri) return;

    let unlisten: (() => void) | undefined;
    let isMounted = true;

    getCurrentWebviewWindow()
      .onDragDropEvent((event) => {
        if (!isMounted) return;
        const payload = event.payload;
        if (payload.type === 'enter' || payload.type === 'over') {
          if (!isDraggingTab()) {
            setIsDragging(true);
          }
        } else if (payload.type === 'leave') {
          setIsDragging(false);
        } else if (payload.type === 'drop') {
          setIsDragging(false);
          const droppedPaths = payload.paths || [];
          const mdPaths = droppedPaths.filter((p) => isMarkdownFile(p));
          if (mdPaths.length === 0) {
            if (droppedPaths.length > 0) {
              onErrorRef.current?.('Markdown (.md, .markdown) ファイルをドロップしてください。');
            }
            return;
          }
          const seenPaths = new Set<string>();
          const uniqueMdPaths = mdPaths.filter((p) => {
            const norm = normalizePath(p);
            if (seenPaths.has(norm)) return false;
            seenPaths.add(norm);
            return true;
          });
          // 複数ファイル同時ドロップ時も順序保証・重複抑止のため順次オープン
          void (async () => {
            for (const mdPath of uniqueMdPaths) {
              if (!isMounted) break;
              await handleSelectFileRef.current(mdPath, null, undefined, false, true);
            }
          })();
        }
      })
      .then((fn) => {
        if (isMounted) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch((err) => {
        console.warn('Failed to listen to native drag-drop event:', err);
      });

    return () => {
      isMounted = false;
      unlisten?.();
    };
  }, []);

  const handleDropFile = useCallback(
    (filePath: string, targetPaneId: string) => {
      handleSelectFile(filePath, null, targetPaneId);
    },
    [handleSelectFile]
  );

  const handleQuickOpenFile = useCallback(
    (targetFilePath: string) => {
      const found = findTabByPath(panes, targetFilePath);
      if (found) {
        setActivePaneId(found.paneId);
        handleSelectTab(found.paneId, found.tab.id);
        return;
      }
      handleSelectFile(targetFilePath);
    },
    [panes, setActivePaneId, handleSelectTab, handleSelectFile]
  );

  // 全ペインで開かれている実ファイルタブの一覧（Diff仮想タブは除外）
  const allOpenTabs = useMemo(() => {
    const list: { filePath: string; fileName: string }[] = [];
    const seen = new Set<string>();
    for (const p of panes) {
      for (const t of p.tabs) {
        if (t.isDiff || t.isGitDiff || !t.filePath) continue;
        const norm = normalizePath(t.filePath);
        if (!seen.has(norm)) {
          seen.add(norm);
          list.push({ filePath: t.filePath, fileName: t.fileName });
        }
      }
    }
    return list;
  }, [panes]);

  // 単一の「ファイルを開く」ハンドラ
  const handleOpenFile = useCallback(async () => {
    if (!isTauri) {
      onError?.(
        'この機能はデスクトップアプリ環境でのみ動作します。ファイルをドラッグ＆ドロップしてください。'
      );
      return;
    }
    try {
      const selected = await openWithDefaultSize({
        multiple: false,
        directory: false,
        title: 'Markdownファイルを選択',
        filters: [
          {
            name: 'Markdown',
            extensions: ['md', 'markdown', 'mdown', 'mkd', 'mdx'],
          },
        ],
      });
      if (!selected) return;
      const selectedPath = Array.isArray(selected) ? selected[0] : selected;
      if (!selectedPath) return;

      const targetPane = panes.find((p) => p.id === activePaneId);
      const normSelected = normalizePath(selectedPath);
      const existingTab = targetPane?.tabs.find(
        (t) => !t.isDiff && !t.isGitDiff && normalizePath(t.filePath) === normSelected
      );

      let resolvedPath = selectedPath;
      let filename = getPathBaseName(selectedPath) || 'Untitled';

      if (existingTab) {
        handleSelectTab(activePaneId, existingTab.id);
        resolvedPath = existingTab.filePath;
        filename = existingTab.fileName;
      } else {
        const [path, text] = await invoke<[string, string]>('read_md_file', { path: selectedPath });
        resolvedPath = path;
        filename = getPathBaseName(path) || 'Untitled';
        const newTab: TabItem = {
          id: generateId(),
          filePath: path,
          fileName: filename,
          content: text,
        };
        addTabToPane(activePaneId, newTab);
      }

      const parentDir = getParentDirPath(resolvedPath);
      const parentDirName = parentDir ? getPathBaseName(parentDir) : null;
      const isAlreadyInFolder = folderPath ? isSubpathOf(resolvedPath, folderPath) : false;

      onAddRecentItem?.({ path: resolvedPath, name: filename, isDir: false });

      if (!isAlreadyInFolder && parentDir && parentDirName) {
        setFolderPath(parentDir);
        setFolderName(parentDirName);
        setIsSidebarOpen(true);
        await loadDirectory(parentDir);
      }
    } catch (err: unknown) {
      onError?.(typeof err === 'string' ? err : 'ファイルの選択に失敗しました。');
    }
  }, [
    activePaneId,
    addTabToPane,
    folderPath,
    handleSelectTab,
    loadDirectory,
    panes,
    setFolderName,
    setFolderPath,
    setIsSidebarOpen,
    onError,
    onAddRecentItem,
  ]);

  const handleDragEnter = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (isDraggingTab() || e.dataTransfer.types.includes('application/json')) return;
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDragging(false);
  }, []);

  // HTML5ファイルドロップ（非Tauri環境用フォールバック）
  const handleDrop = useCallback(
    async (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragging(false);

      if (isDraggingTab() || e.dataTransfer.types.includes('application/json')) return;
      // Tauri環境ではネイティブ onDragDropEvent で実パス付きで処理するため二重読み込みを回避
      if (isTauri) return;

      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;

      const file = files[0];
      if (!isMarkdownFile(file.name)) {
        onError?.('Markdown (.md, .markdown) ファイルをドロップしてください。');
        return;
      }

      try {
        const text = await file.text();
        const html = await invoke<string>('parse_markdown', { md: text });
        const newTab: TabItem = {
          id: generateId(),
          filePath: '',
          fileName: file.name,
          content: html,
          isStandalone: true,
        };
        addTabToPane(activePaneId, newTab);
      } catch {
        onError?.('ファイルの読み込みに失敗しました。');
      }
    },
    [activePaneId, addTabToPane, onError]
  );

  return {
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
  };
}
