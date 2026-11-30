// 地址工具:可保存判定、展示格式化、稳定匹配。

export function isHttpUrl(url: string): boolean {
  return url.startsWith('http://') || url.startsWith('https://');
}

export function normalizeHttpUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
  } catch {
    return undefined;
  }
}

export interface DisplayAddress {
  host: string; // hostname[:port]
  path: string; // path + query
  fragment: string; // 含 #
}

export function displayAddress(url: string): DisplayAddress {
  if (!url) return { host: '', path: '', fragment: '' };
  try {
    const u = new URL(url);
    const host = u.port ? `${u.hostname}:${u.port}` : u.hostname;
    const path = `${u.pathname}${u.search}`;
    const fragment = u.hash;
    return { host, path, fragment };
  } catch {
    return { host: url, path: '', fragment: '' };
  }
}

/** 用于行内展示的区分性地址:优先突出与差异相关的部分。 */
export function addressBadge(url: string): string {
  const d = displayAddress(url);
  if (!d.host) return '';
  return `${d.host}${d.path}${d.fragment}`;
}

/** 同一列表去重判定:完整 URL 精确匹配(含查询参数、片段、端口)。 */
export function sameUrl(a: string, b: string): boolean {
  return a === b && a !== '';
}
