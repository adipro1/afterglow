import { app } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SettingsSchema, defaultSettings, type Settings } from '@shared/settings';
import { writeAtomic } from './write-file';

/**
 * Small JSON settings store in the user's app-data folder.
 * Reads synchronously once at startup; writes are debounced and atomic (write temp, then rename).
 */
export class SettingsStore {
  private data: Settings;
  private readonly file: string;
  private writeTimer: NodeJS.Timeout | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(dir = app.getPath('userData')) {
    this.file = join(dir, 'settings.json');
    this.data = this.load();
  }

  get(): Settings {
    return this.data;
  }

  update(patch: Partial<Settings>): void {
    this.data = { ...this.data, ...patch };
    this.scheduleWrite();
  }

  flush(): Promise<void> {
    if (this.writeTimer) clearTimeout(this.writeTimer);
    this.writeTimer = null;
    return this.write();
  }

  private load(): Settings {
    try {
      const parsed = SettingsSchema.safeParse(JSON.parse(readFileSync(this.file, 'utf8')));
      return parsed.success ? parsed.data : { ...defaultSettings };
    } catch {
      return { ...defaultSettings };
    }
  }

  private scheduleWrite(): void {
    if (this.writeTimer) clearTimeout(this.writeTimer);
    this.writeTimer = setTimeout(() => void this.write(), 400);
  }

  private write(): Promise<void> {
    this.writing = this.writing.then(() => this.writeNow());
    return this.writing;
  }

  private async writeNow(): Promise<void> {
    try {
      await writeAtomic(this.file, JSON.stringify(this.data, null, 2));
    } catch (err) {
      console.error('[settings] write failed', err);
    }
  }
}
