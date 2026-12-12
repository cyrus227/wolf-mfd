import * as fs from 'node:fs';
import * as path from 'node:path';
import { AppSettings, mergeSettings } from '../shared/types';

export class SettingsStore {
  settings: AppSettings;
  constructor(private file: string) {
    this.settings = this.load();
  }
  private load(): AppSettings {
    try {
      return mergeSettings(JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<AppSettings>);
    } catch {
      return mergeSettings(null);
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
