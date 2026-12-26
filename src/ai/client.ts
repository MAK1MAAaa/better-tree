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

async function readJSON(response: Response, limit: number): Promise<unknown> {
  const reader = response.body?.getReader();
  const invalid = new Error('模型服务响应无效，请检查接口地址和模型名称。');
  if (!reader) throw invalid;
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw new Error('模型响应中断，请稍后重试。');
    });
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new Error('模型响应过大，已取消处理。');
    }
    parts.push(value);
  }
  try {
    const data = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (!data?.error) return data;
  } catch {
    // The server may include credentials or source in error messages. Never echo those.
  }
  throw invalid;
}

async function requestJSON(
  endpoint: string,
  key: string | undefined,
  body: string | undefined,
  signal: AbortSignal,
  fetcher: typeof fetch,
  timeoutMs: number
): Promise<unknown> {
  const listing = body === undefined;
  const url = normalizeEndpoint(endpoint) + (listing ? '/models' : '/chat/completions');
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) throw new Error('已取消模型请求。');
  signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetcher(url, {
        method: listing ? 'GET' : 'POST',
        body,
        redirect: 'error',
        signal: controller.signal,
        headers: {
          ...(listing ? {} : { 'Content-Type': 'application/json' }),
          ...(key ? { Authorization: 'Bearer ' + key } : {}),
        },
      });
    } catch {
      throw new Error('无法连接模型服务，请检查地址和网络。为保护凭据，接口不允许重定向。');
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 401 || response.status === 403)
        throw new Error('模型服务拒绝访问，请检查 API Key 和模型权限。');
      if (response.status === 429) throw new Error('模型服务已限流，请稍后重试。');
      if (listing && [404, 405, 501].includes(response.status))
        throw new Error('服务未提供模型列表，请手动填写模型名称。');
      throw new Error('模型请求失败（HTTP ' + response.status + '）。');
    }
    const result = await readJSON(response, listing ? 2 * 1024 * 1024 : 128 * 1024);
    controller.signal.throwIfAborted();
    return result;
  } catch (error) {
    if (signal.aborted) throw new Error('已取消模型请求。');
    if (controller.signal.aborted) throw new Error('模型请求超时，请稍后重试。');
    if (error instanceof TypeError) throw new Error('模型响应中断，请稍后重试。');
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}

export async function requestCompletion(
  endpoint: string,
  key: string | undefined,
  body: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  timeoutMs = 60_000
): Promise<string> {
  const data = (await requestJSON(endpoint, key, body, signal, fetcher, timeoutMs)) as {
    choices?: { message?: { content?: unknown } }[];
  } | null;
  const content = data?.choices?.[0]?.message?.content;
  if (Array.isArray(data?.choices) && typeof content === 'string' && content.trim()) return content;
  throw new Error('模型服务响应无效，请检查接口地址和模型名称。');
}

export async function requestModels(
  endpoint: string,
  key: string | undefined,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  timeoutMs = 15_000
): Promise<string[]> {
  const data = (await requestJSON(endpoint, key, undefined, signal, fetcher, timeoutMs)) as {
    data?: unknown;
    models?: unknown;
  } | null;
  const records = Array.isArray(data) ? data : data?.data ?? data?.models;
  const invalid = new Error('模型列表响应无效，请检查接口地址或手动填写模型名称。');
  if (!Array.isArray(records)) throw invalid;
  if (records.length > 10_000) throw new Error('模型列表过大，请手动填写模型名称。');
  const ids = new Set<string>();
  for (const record of records) {
    const value = typeof record === 'string' ? record : record?.id ?? record?.name;
    if (typeof value !== 'string' || /\p{Cc}/u.test(value)) continue;
    const id = value.trim();
    if (!id || id.length > 512 || (key && id.includes(key))) continue;
    ids.add(id);
  }
  if (records.length && !ids.size) throw invalid;
  return [...ids];
}
