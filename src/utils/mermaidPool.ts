/**
 * ダイナミックインポート型 Mermaid レンダラー管理シングルトン
 * メインバンドルへの Mermaid 非包含を維持し、初回描画時に遅延ロードする。
 * 非表示の DOM コンテナを使用してレンダリングし、SVG 文字列を取得する。
 */

type MermaidAPI = {
  initialize: (config: Record<string, unknown>) => void;
  render: (id: string, text: string, container?: Element) => Promise<{ svg: string }>;
};

const MAX_CACHE_SIZE = 100;

export class MermaidPool {
  private mermaid: MermaidAPI | null = null;
  private loadPromise: Promise<MermaidAPI> | null = null;
  private currentTheme: 'light' | 'dark' | null = null;
  private cache = new Map<string, string>();
  private idleTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private reqCounter = 0;
  // Mermaidグローバル設定の競合を防ぐ直列化キュー
  private renderQueue: Promise<unknown> = Promise.resolve();

  // 3分（180秒）のアイドル自動破棄
  private readonly IDLE_TTL = 3 * 60 * 1000;

  /**
   * Mermaid をダイナミックインポートで遅延ロード
   */
  private async loadMermaid(): Promise<MermaidAPI> {
    if (this.mermaid) return this.mermaid;

    if (!this.loadPromise) {
      this.loadPromise = import('mermaid')
        .then((mod) => {
          const mermaid = mod.default;
          this.mermaid = mermaid;
          return mermaid;
        })
        .catch((err) => {
          // ロード失敗時に再試行できるようPromiseをリセット
          this.loadPromise = null;
          throw err;
        });
    }

    return this.loadPromise;
  }

  /**
   * テーマの更新（変更時のみ再初期化）
   */
  private updateTheme(mermaid: MermaidAPI, theme: 'light' | 'dark') {
    if (this.currentTheme === theme) return;
    this.currentTheme = theme;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: theme === 'dark' ? 'dark' : 'default',
      themeVariables:
        theme === 'dark'
          ? {
              darkMode: true,
              background: '#0d1117',
            }
          : {
              darkMode: false,
            },
      fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    });
  }

  /**
   * レンダリング用の非表示コンテナを確保
   */
  private createContainer(): HTMLDivElement {
    const container = document.createElement('div');
    container.id = `feathermark-mermaid-render-container-${++this.reqCounter}`;
    container.style.position = 'fixed';
    container.style.left = '-9999px';
    container.style.top = '-9999px';
    container.style.width = '1200px';
    container.style.height = '800px';
    container.style.opacity = '0';
    container.style.pointerEvents = 'none';
    container.setAttribute('aria-hidden', 'true');
    document.body.appendChild(container);
    return container;
  }

  private resetIdleTimer() {
    if (this.idleTimeoutId) {
      clearTimeout(this.idleTimeoutId);
      this.idleTimeoutId = null;
    }
    this.idleTimeoutId = setTimeout(() => {
      this.destroy();
    }, this.IDLE_TTL);
  }

  private setCache(key: string, value: string) {
    if (this.cache.size >= MAX_CACHE_SIZE) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, value);
  }

  /**
   * Mermaid 図をレンダリングして SVG 文字列を取得（直列実行でグローバル状態競合を防止）
   */
  public render(code: string, theme: 'light' | 'dark'): Promise<string> {
    const trimmedCode = code.trim();
    if (!trimmedCode) {
      return Promise.resolve('');
    }

    const cacheKey = `${theme}:::${trimmedCode}`;
    const cached = this.cache.get(cacheKey);
    if (cached) {
      this.resetIdleTimer();
      return Promise.resolve(cached);
    }

    const task = this.renderQueue.then(async () => {
      // キュー待機中に別タスクが同図をキャッシュしていた場合は即返す
      const cachedAgain = this.cache.get(cacheKey);
      if (cachedAgain) {
        this.resetIdleTimer();
        return cachedAgain;
      }

      const mermaid = await this.loadMermaid();
      this.updateTheme(mermaid, theme);
      this.resetIdleTimer();

      const container = this.createContainer();
      const renderId = `mermaid_render_${this.reqCounter}_${Date.now()}`;

      try {
        const { svg } = await mermaid.render(renderId, trimmedCode, container);
        this.setCache(cacheKey, svg);
        return svg;
      } catch (err: unknown) {
        try {
          const stray = document.querySelectorAll(`[id^="${renderId}"], [id^="d${renderId}"]`);
          stray.forEach((el) => el.remove());
        } catch {
          // ignore
        }

        const errorMessage = err instanceof Error ? err.message : String(err);
        throw new Error(errorMessage);
      } finally {
        if (container.isConnected) {
          container.remove();
        }
      }
    });

    // キューの次タスクが前エラーで止まらないようにする
    this.renderQueue = task.catch(() => undefined);
    return task;
  }

  /**
   * リソースを完全解放（3分アイドル時または明示的呼出し）
   */
  public destroy() {
    if (this.idleTimeoutId) {
      clearTimeout(this.idleTimeoutId);
      this.idleTimeoutId = null;
    }

    this.cache.clear();
    this.currentTheme = null;
  }
}

export const mermaidPool = new MermaidPool();
