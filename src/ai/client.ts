export function normalizeEndpoint(input: string): string {
  const value = input.trim();
  const invalid = new Error('请输入 HTTPS 接口根地址，不包含凭据、查询参数或片段。本机回环地址允许 HTTP。');
  if (!/^https?:\/\//i.test(value) || /[\s?#\\]/.test(value)) throw invalid;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw invalid;
  }
  const local =
    url.hostname === 'localhost' || url.hostname === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(url.hostname);
  if (url.username || url.password || (url.protocol !== 'https:' && !local)) throw invalid;
  return url.href.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
}

async function readContent(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  const invalid = new Error('模型服务响应无效，请检查接口地址和模型名称。');
  if (!reader) throw invalid;
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 128 * 1024) {
      await reader.cancel();
      throw new Error('模型响应过大，已取消处理。');
    }
    parts.push(value);
  }
  try {
    const data = JSON.parse(Buffer.concat(parts).toString('utf8'));
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content === 'string' && content.trim()) return content;
  } catch {
    // The server may include credentials or source in error messages. Never echo those.
  }
  throw invalid;
}

export async function requestCompletion(
  endpoint: string,
  key: string | undefined,
  body: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  timeoutMs = 60_000
): Promise<string> {
  const url = normalizeEndpoint(endpoint) + '/chat/completions';
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.throwIfAborted();
  signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetcher(url, {
        method: 'POST',
        body,
        redirect: 'error',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
      });
    } catch {
      throw new Error('无法连接模型服务，请检查地址和网络。为保护凭据，接口不允许重定向。');
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 401 || response.status === 403)
        throw new Error('模型服务拒绝访问，请检查 API Key 和模型权限。');
      if (response.status === 429) throw new Error('模型服务已限流，请稍后重试。');
      throw new Error('模型请求失败（HTTP ' + response.status + '）。');
    }
    return await readContent(response);
  } catch (error) {
    if (signal.aborted) throw new Error('已取消生成说明。');
    if (controller.signal.aborted) throw new Error('模型请求超时，请稍后重试。');
    if (error instanceof TypeError) throw new Error('模型响应中断，请稍后重试。');
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}
