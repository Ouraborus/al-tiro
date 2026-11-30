export type RouteParams = Readonly<Record<string, string>>;

export interface RoutePattern {
  readonly path: string;
  match(pathname: string): RouteParams | null;
}

/**
 * Compiles `/s/:storeCode` style paths. Segments are literal or `:name` (one non-empty segment).
 * A trailing slash is ignored. No wildcards: every screen has an explicit address.
 */
export function compileRoute(path: string): RoutePattern {
  if (!path.startsWith('/')) throw new Error(`Route "${path}" must start with "/"`);
  const names: string[] = [];
  const source = trimSlash(path)
    .split('/')
    .map((segment) => {
      if (!segment.startsWith(':')) return escapeRegExp(segment);
      const name = segment.slice(1);
      if (!/^\w+$/.test(name)) throw new Error(`Invalid parameter "${segment}" in route "${path}"`);
      names.push(name);
      return '([^/]+)';
    })
    .join('/');
  const regex = new RegExp(`^${source}$`);

  return {
    path,
    match(pathname) {
      const found = regex.exec(trimSlash(pathname));
      if (!found) return null;
      const params: Record<string, string> = {};
      names.forEach((name, i) => {
        params[name] = safeDecode(found[i + 1] ?? '');
      });
      return params;
    },
  };
}

const trimSlash = (path: string): string => (path.length > 1 ? path.replace(/\/+$/, '') : path);

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const safeDecode = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};
