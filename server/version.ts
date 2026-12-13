import fs from 'fs';
import path from 'path';

export interface AppVersionInfo {
  version: string;
  baseVersion: string;
  channel: string;
  iteration: number;
  commit?: string;
}

export function getAppVersionInfo(): AppVersionInfo {
  const envVersion = (process.env.APP_VERSION || '').trim();
  const versionPath = path.resolve(process.cwd(), 'version.json');
  try {
    const raw = JSON.parse(fs.readFileSync(versionPath, 'utf8')) as Partial<AppVersionInfo>;
    const version = envVersion || String(raw.version || 'v1.0-alpha');
    return {
      version,
      baseVersion: String(raw.baseVersion || '1.0'),
      channel: String(raw.channel || 'alpha'),
      iteration: Number.isFinite(Number(raw.iteration)) ? Number(raw.iteration) : 0,
      ...(raw.commit ? { commit: String(raw.commit) } : {}),
    };
  } catch {
    return {
      version: envVersion || 'v1.0-alpha',
      baseVersion: '1.0',
      channel: 'alpha',
      iteration: 0,
    };
  }
}
