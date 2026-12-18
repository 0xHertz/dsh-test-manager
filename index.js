/**
 * dsh-test-manager — Host half of the bundle.
 *
 * Exposes a JSON API + report HTML under /dsh-test-manager/api/** on the
 * running DSH web server. Test runs execute in fresh DSH Sessions created
 * through the Host `sessionController` service (cwd = project path); the
 * session follows the project's .dsh/commands/<command>.md instructions.
 * All state handling lives in engine/core.js.
 */
import { TestManagerCore } from './engine/core.js';

export const inject = ['webServer', 'connection'];

const API_PREFIX = '/dsh-test-manager/api';

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(payload));
}

export function apply(ctx, config) {
  const services = {
    get sessionController() { return ctx.get('sessionController'); },
    get workspaceRegistry() { return ctx.get('workspaceRegistry'); },
    get sessionTitle() { return ctx.get('sessionTitle'); },
  };
  const core = new TestManagerCore({ config, packageRoot: import.meta.dirname, services });
  const connection = Reflect.get(ctx, 'connection');

  const handler = async (req, res) => {
    // Same trust fence every Host HTTP route uses: origin + login token.
    // Exception: a reportview GET carrying a live grant token minted by
    // POST open — the system-browser tab has no login token to present.
    const url = new URL(String(req.url || ''), 'http://localhost');
    const route = url.pathname.slice(API_PREFIX.length).replace(/^\//, '');
    const method = String(req.method || 'GET').toUpperCase();
    const grantOk = method === 'GET' && route.startsWith('projects/') && core.verifyReportGrant(route, url, req);
    if (!grantOk && connection && typeof connection.requestRejection === 'function') {
      const rejection = connection.requestRejection(req);
      if (rejection !== undefined) {
        res.statusCode = rejection;
        res.end();
        return;
      }
    }
    try {
      const result = await core.handle(method, route, url, req);
      if (result === undefined) {
        sendJson(res, 404, { error: 'not-found', message: `unknown route: ${route}` });
        return;
      }
      if (result.raw !== undefined) {
        res.statusCode = result.status || 200;
        res.setHeader('content-type', result.contentType || 'text/plain; charset=utf-8');
        res.setHeader('cache-control', 'no-store');
        res.end(result.raw);
        return;
      }
      sendJson(res, result.status || 200, result.body ?? result);
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 500;
      sendJson(res, status, { error: String(error?.code || 'internal'), message: String(error?.message || error) });
    }
  };

  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: API_PREFIX, handler }),
    'dsh-test-manager: api routes',
  );

  ctx.effect(() => core.dispose(), 'dsh-test-manager: dispose runs');
}
