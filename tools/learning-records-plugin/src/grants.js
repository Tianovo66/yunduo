import { randomBytes } from 'node:crypto';

// Read-only delegation, never a login token. Each use still revalidates login upstream.
export function createGrants({ now = Date.now, limit = 1000 } = {}) {
  const entries = new Map();
  const prune = () => { for (const [code, value] of entries) if (now() >= value.expires) entries.delete(code); };
  return {
    issue(authorization) {
      prune();
      if (entries.size >= limit) return null;
      const code = randomBytes(24).toString('base64url'), expires = now() + 300000;
      entries.set(code, { authorization, expires, uses: 40 });
      return { learning_code: code, expires_at: new Date(expires).toISOString(), scope: ['summary', 'trend'], usage_limit: 40 };
    },
    resolve(code) {
      if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(code)) return null;
      const entry = entries.get(code);
      if (!entry || now() >= entry.expires || entry.uses <= 0) { entries.delete(code); return null; }
      entry.uses -= 1;
      return entry.authorization;
    },
    revoke(code) { entries.delete(code); },
  };
}
