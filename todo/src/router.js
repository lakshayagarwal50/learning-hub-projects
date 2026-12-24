// Finds the right function for a method and a path.
import { HttpError } from './http.js';

export function createRouter() {
  const routes = []; // { method, parts, handler }

  return {
    add(method, pattern, handler) {
      routes.push({ method, parts: pattern.split('/'), handler });
    },

    find(method, pathname) {
      const path = pathname.split('/');
      const allowed = new Set();

      for (const { method: routeMethod, parts, handler } of routes) {
        const params = match(parts, path);
        if (!params) continue;
        if (routeMethod === method || (routeMethod === 'GET' && method === 'HEAD')) return { handler, params };
        allowed.add(routeMethod);
        if (routeMethod === 'GET') allowed.add('HEAD');
      }

      if (allowed.size > 0) {
        const allow = [...allowed].join(', ');
        throw new HttpError(405, 'method_not_allowed', `Allowed here: ${allow}`, { Allow: allow });
      }
      throw new HttpError(404, 'not_found', 'There is nothing at this address');
    },
  };
}

// ['', 'tasks', ':id'] and ['', 'tasks', '7'] → { id: '7' }. No match → null.
function match(parts, path) {
  if (parts.length !== path.length) return null;
  const params = {};
  for (const [i, part] of parts.entries()) {
    if (part.startsWith(':')) params[part.slice(1)] = path[i];
    else if (part !== path[i]) return null;
  }
  return params;
}
