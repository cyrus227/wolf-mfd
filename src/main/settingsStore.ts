import * as fs from 'node:fs';
import * as path from 'node:path';
import { AppSettings, mergeSettings } from '../shared/types';

export class SettingsStore {
  settings: AppSettings;
  constructor(private file: string) {
    this.settings = this.load();
  }
  private load(): AppSettings {
    let raw: string;
    try {
      raw = fs.readFileSync(this.file, 'utf8');
    } catch {
      return mergeSettings(null); // no file yet: fresh install
    }
    try {
      return mergeSettings(JSON.parse(raw) as Partial<AppSettings>);
    } catch {
      // TASK-010S3: corrupt existing settings must not be silently
      // clobbered (onboardingDone reset). Back it up, warn, and treat
      // as an existing install so the guide does not reappear.
      const backup = `${this.file}.corrupt-${Date.now()}.bak`;
      try { fs.copyFileSync(this.file, backup); } catch { /* keep going */ }
      console.warn(`[settings] corrupt settings file backed up to ${backup}`);
      return mergeSettings({ onboardingDone: true });
    }
  }
  update(partial: Partial<AppSettings>): AppSettings {
    this.settings = mergeSettings({ ...this.settings, ...partial });
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(this.settings, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
    return this.settings;
  }
}
