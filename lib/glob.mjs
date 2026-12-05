const escape = (s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&');

// Supports `**/`, `**`, `*`, `?` and `{a,b}`. Enough for full_paths in config.json.
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      i++;
      if (glob[i + 1] === '/') {
        i++;
        re += '(?:.*/)?';
      } else {
        re += '.*';
      }
    } else if (c === '*') {
      re += '[^/]*';
    } else if (c === '?') {
      re += '[^/]';
    } else if (c === '{') {
      const end = glob.indexOf('}', i);
      re += '(?:' + glob.slice(i + 1, end).split(',').map(escape).join('|') + ')';
      i = end;
    } else {
      re += escape(c);
    }
  }
  return new RegExp('^' + re + '$', 'i');
}

export function matchesAny(file, globs) {
  return globs.some((g) => globToRegExp(g).test(file));
}
