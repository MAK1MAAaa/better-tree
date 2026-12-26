export function validRelativePath(id: string): boolean {
  return (
    !!id &&
    !id.includes('\\') &&
    !id.includes('\0') &&
    !/^[A-Za-z]:/.test(id) &&
    id.split('/').every((part) => !!part && part !== '.' && part !== '..')
  );
}

const hidden = new Set(['.git', 'node_modules', '.better-tree.json']);

// A star spans characters within a segment, a double star spans whole segments.
// Matching without user-supplied regexes also works on older extension hosts.
function glob(input: string | string[], pattern: string | string[], star: string): boolean {
  let i = 0,
    j = 0,
    retry = -1,
    next = 0;
  while (i < input.length) {
    if (pattern[j] === star) {
      retry = j++;
      next = i;
    } else if (
      j < pattern.length &&
      (star === '*' ? pattern[j] === '?' || input[i] === pattern[j] : glob(input[i], pattern[j], '*'))
    ) {
      i++;
      j++;
    } else if (retry >= 0) {
      j = retry + 1;
      i = ++next;
    } else {
      return false;
    }
  }
  while (pattern[j] === star) j++;
  return j === pattern.length;
}

export function exclusionFilter(excludes: string[]): (id: string, name: string) => boolean {
  const rules = excludes
    .filter((rule) => typeof rule === 'string')
    .map((rule) =>
      rule
        .replace(/\\/g, '/')
        .replace(/^(?:\.\/|\/)/, '')
        .replace(/\/+$/, '')
    )
    .filter(Boolean)
    .map((rule) => ({
      pattern: rule.includes('/') ? rule.split('/') : rule,
      literal: !/[?*]/.test(rule),
    }));
  return (id, name) =>
    hidden.has(name) ||
    /^\.better-tree\.[\da-f-]+\.tmp$/i.test(name) ||
    rules.some(({ pattern, literal }) => {
      if (typeof pattern === 'string') return literal ? name === pattern : glob(name, pattern, '*');
      return glob(id.split('/'), pattern, '**');
    });
}
