// 外連開啟防護：只允許 http/https 交給系統瀏覽器。
// file://、自訂 protocol、javascript: 等一律拒絕，避免網站頁面
// 經 window.open / 導航觸發本機程式或檔案開啟。
export function isSafeExternalUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}
