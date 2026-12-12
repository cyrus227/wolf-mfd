// 除錯 log 格式化（純函式）：遮蔽 token 與個人路徑後輸出文字。
export function redactDebugText(text: string): string {
  return String(text ?? '')
    .replace(/(token\s*[=:]\s*)\S+/gi, '$1<redacted>')
    .replace(/Bearer\s+\S+/gi, 'Bearer <redacted>')
    .replace(/([A-Za-z]:\\Users\\)[^\\\s]+/g, '$1<user>')
    .replace(/(\/(?:home|Users)\/)[^\/\s]+/g, '$1<user>');
}

export interface DebugLogInput {
  version: string;
  generatedAt: string;
  platform: string;
  windowBounds: unknown;
  contentBounds: unknown;
  website: unknown;
  consoleMessages: string[];
  bridge: unknown;
  grpc: unknown;
  devServerUrl: string | null;
  port5173Note: string;
}

export function formatDebugLog(input: DebugLogInput): string {
  const section = (title: string, value: unknown) =>
    `\n[${title}]\n${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}\n`;
  return redactDebugText([
    'Wolf MFD debug log',
    `version: ${input.version}`,
    `generatedAt: ${input.generatedAt}`,
    `platform: ${input.platform}`,
    section('window', { bounds: input.windowBounds, contentBounds: input.contentBounds }),
    section('website', input.website),
    section('website console', input.consoleMessages.length ? input.consoleMessages.join('\n') : '(none)'),
    section('bridge', input.bridge),
    section('grpc', input.grpc),
    section('dev server', {
      viteDevServerUrl: input.devServerUrl,
      port5173: input.port5173Note,
    }),
  ].join('\n'));
}

export function debugSummary(input: DebugLogInput): string {
  return redactDebugText(
    `Wolf MFD v${input.version} | website=${JSON.stringify(input.website)} | grpc=${JSON.stringify(input.grpc)} | bridge=${JSON.stringify(input.bridge)}`,
  ).slice(0, 1000);
}
