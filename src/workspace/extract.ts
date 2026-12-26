const clean = (text: string): string =>
  text
    .replace(/^@(?:fileoverview|file|description|module)\b\s*/i, '')
    .replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);

function useful(text: string): boolean {
  return (
    !!text &&
    !/^(?:copyright\b|license\b|SPDX-|@(?:ts-|license|copyright|param|returns?)|eslint|prettier-|\s*[-=*]{3,})/i.test(
      text
    )
  );
}

/** Only use documentation at the start of the file, never arbitrary source lines. */
export function extractText(name: string, source: string): string {
  const text = source
    .slice(0, 8192)
    .replace(/^\uFEFF/, '')
    .replace(/^#!.*(?:\r?\n|$)/, '')
    .trimStart();
  if (!text || text.includes('\0') || text.includes('\uFFFD')) return '';
  if (/\.(?:md|mdx|markdown|rst)$/i.test(name) || /^readme(?:\.txt)?$/i.test(name)) {
    const lines = text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').split(/\r?\n/);
    let title = '';
    for (const line of lines) {
      const value = line.trim();
      if (!value || /^([=*-]{3,}|<|!\[|\[!\[)/.test(value)) continue;
      if (/^(```|~~~)/.test(value)) break;
      if (/^#+\s/.test(value)) {
        if (title) break;
        title = clean(value.replace(/^#+\s+/, ''));
      } else if (useful(value)) return clean(value);
    }
    return title;
  }
  const block =
    text.match(/^\/\*+([\s\S]*?)\*\//) ||
    text.match(/^<!--([\s\S]*?)-->/) ||
    (/\.py[iw]?$/i.test(name) && text.match(/^(?:"""|''')([\s\S]*?)(?:"""|''')/));
  for (const raw of (block ? block[1] : text).split(/\r?\n/).slice(0, 24)) {
    if (!block && !/^\s*(?:\/\/|#|--|;)/.test(raw)) break;
    const line = clean(raw.replace(/^\s*(?:\*+|\/{2,}|#+|--+|;+|!)/, '').trim());
    if (useful(line)) return line;
  }
  return '';
}
