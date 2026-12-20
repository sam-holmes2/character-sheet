// @verify-web-version: 1.0.0
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import config from '../../verify.config';
import { resolveServedDir, serveDist } from './harness';

export default async function globalSetup(): Promise<() => Promise<void>> {
  if (process.env.VERIFY_BASE_URL) {
    return async () => {};
  }
  if (config.target.kind === 'file') {
    const entry = resolve(process.cwd(), config.target.entry ?? 'index.html');
    process.env.VERIFY_BASE_URL = pathToFileURL(entry).href;
    return async () => {};
  }
  const servedDir = resolveServedDir(config);
  const spaFallback = config.target.spaFallback ?? config.target.kind === 'dist';
  const entry = config.target.entry ?? 'index.html';
  const server = await serveDist(servedDir, { spaFallback, entry });
  process.env.VERIFY_BASE_URL = server.url;
  return async () => {
    await server.close();
  };
}

export function entryFilePath(): string {
  return join(resolveServedDir(config), config.target.entry ?? 'index.html');
}
