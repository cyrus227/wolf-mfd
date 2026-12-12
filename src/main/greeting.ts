// Telemetry 連線問候排程：每次軟體啟動（process）連上時播一次。
// 競態防護（v0.1.28 實機：啟動時問候遺失）：gRPC 可能在 renderer
// 語音引擎訂閱前就連上，broadcast 會消費 pendingNewAlerts 使問候遺失。
// 因此問候須同時滿足：連上後滿 2 秒、renderer 已回報就緒，才送出；
// 未就緒則保留待送，就緒後補送。同一啟動只播一次，斷線重連不重播。
export const GREETING_DELAY_MS = 2000;

export class GreetingGate {
  private greeted = false;
  private connectedAt: number | null = null;
  private rendererReady = false;

  /** gRPC 狀態變化；首次 connected 記錄時間並排入待送。 */
  onGrpcState(state: string, now = Date.now()): void {
    if (state === 'connected' && !this.greeted && this.connectedAt === null) {
      this.connectedAt = now;
    }
  }

  /** renderer 語音引擎已訂閱 state 更新。 */
  onRendererReady(): void {
    this.rendererReady = true;
  }

  /** 回傳 true 表示此刻應送出問候（僅一次）。 */
  poll(now = Date.now()): boolean {
    if (this.greeted || this.connectedAt === null || !this.rendererReady) return false;
    if (now - this.connectedAt < GREETING_DELAY_MS) return false;
    this.greeted = true;
    return true;
  }
}
