// バックアップファイルの作成と読み込み（画面とは独立。src/backup.test.ts でテスト）

import {
  normalizeOverrides,
  normalizePlacements,
  normalizeSettings,
  normalizeTasks,
  splitLongPlacements,
} from './normalize';
import { normalizeFocusSettings, normalizeSessions, type FocusSettings, type Session } from './focus';
import type { Placement, Settings, Task, WorkOverrides } from './types';

export const BACKUP_APP = 'task-auto-scheduler';
/** バックアップファイルの形のバージョン。形を変えたら上げて、parseBackup で古い形も読めるようにする */
export const BACKUP_VERSION = 1;

export interface BackupData {
  tasks: Task[];
  placements: Placement[];
  settings: Settings;
  workOverrides: WorkOverrides;
  /** 作業記録（古いバックアップにはない） */
  sessions: Session[];
  /** 集中タイマーの設定（古いバックアップにはない） */
  focusSettings: FocusSettings;
}

export interface BackupFile {
  app: typeof BACKUP_APP;
  version: number;
  exportedAt: string;
  data: BackupData;
}

export type ParseResult =
  | { ok: true; data: BackupData; exportedAt: string | null }
  | { ok: false; error: string };

export function createBackup(data: BackupData, now: Date = new Date()): BackupFile {
  return { app: BACKUP_APP, version: BACKUP_VERSION, exportedAt: now.toISOString(), data };
}

export function backupFileName(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `yarukoto-backup_${stamp}.json`;
}

export function parseBackup(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'ファイルを読み込めませんでした（バックアップファイルの形式ではありません）。' };
  }
  if (typeof raw !== 'object' || raw === null || (raw as { app?: unknown }).app !== BACKUP_APP) {
    return { ok: false, error: 'このアプリのバックアップファイルではありません。' };
  }
  const file = raw as { version?: unknown; exportedAt?: unknown; data?: unknown };
  if (typeof file.version !== 'number') {
    return { ok: false, error: 'バックアップファイルが壊れているようです（バージョン情報がありません）。' };
  }
  if (file.version > BACKUP_VERSION) {
    return { ok: false, error: '新しいバージョンのアプリで作られたファイルです。アプリを更新してから読み込んでください。' };
  }
  const d = file.data;
  if (typeof d !== 'object' || d === null || !Array.isArray((d as { tasks?: unknown }).tasks)) {
    return { ok: false, error: 'バックアップファイルが壊れているようです（タスクのデータがありません）。' };
  }
  const data = d as Record<string, unknown>;

  const tasks = normalizeTasks(data.tasks);
  const settings = normalizeSettings(data.settings);
  const taskIds = new Set(tasks.map((t) => t.id));
  // 1時間枠なら、3時間枠だったころのブロックを1時間ずつに分ける
  const rawPlacements = normalizePlacements(data.placements);
  const sized = settings.slotLength === 1 ? splitLongPlacements(rawPlacements) : rawPlacements;
  // 同じ枠に2つ入っていたら最初の1つだけ残す
  const seen = new Set<string>();
  const placements = sized.filter((p) => {
    const key = `${p.date}@${p.slotStart}`;
    if (!taskIds.has(p.taskId) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return {
    ok: true,
    exportedAt: typeof file.exportedAt === 'string' ? file.exportedAt : null,
    data: {
      tasks,
      placements,
      settings,
      workOverrides: normalizeOverrides(data.workOverrides),
      sessions: normalizeSessions(data.sessions),
      focusSettings: normalizeFocusSettings(data.focusSettings),
    },
  };
}
