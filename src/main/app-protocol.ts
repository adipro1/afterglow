import { net, protocol } from 'electron';
import { isAbsolute, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * The app's page is served from its own address (app://afterglow/) instead of file://, so it has
 * no way to reach other files on the computer: only what is inside the app's own folder exists.
 */
const SCHEME = 'app';
const HOST = 'afterglow';
export const APP_URL = `${SCHEME}://${HOST}/index.html`;

/** Must run before the app is ready. */
export function declareAppProtocol(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

export function serveApp(folder: string): void {
  const missing = () => new Response('Not found', { status: 404 });
  protocol.handle(SCHEME, (request) => {
    try {
      const url = new URL(request.url);
      const file = join(folder, decodeURIComponent(url.pathname));
      const inside = relative(folder, file);
      if (url.host !== HOST || !inside || inside.startsWith('..') || isAbsolute(inside))
        return missing();
      return net.fetch(pathToFileURL(file).toString()).catch(missing);
    } catch {
      return missing();
    }
  });
}
