type Params = Readonly<Record<string, string>>;

/** `/v1/sessions/{sessionId}/cart` + `{ sessionId: 'a b' }` → `/v1/sessions/a%20b/cart` */
export function fillPath(path: string, params: Params): string {
  return path.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`Missing path parameter "${name}" for ${path}`);
    return encodeURIComponent(value);
  });
}
