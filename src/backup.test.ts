import { describe, expect, it } from 'vitest';
import { BACKUP_VERSION, backupFileName, createBackup, parseBackup, type BackupData } from './backup';
import { DEFAULT_FOCUS } from './focus';
import { DEFAULT_SETTINGS } from './types';

const sample: BackupData = {
  tasks: [
    {
      id: 't1',
      name: 'レポート',
      dailyHours: 2,
      deadline: '2026-12-20',
      priority: 'high',
      timePref: 'morning',
      timeStrict: true,
      memo: 'メモ',
      done: false,
      createdAt: 1,
    },
  ],
  placements: [{ id: 'p1', taskId: 't1', date: '2026-12-15', slotStart: 10, hours: 1, pinned: true }],
  settings: { ...DEFAULT_SETTINGS, workWeekdays: [2, 5], blockedSlots: { '1': [10] } },
  workOverrides: { '2026-12-16': true },
  sessions: [
    { id: 's1', taskId: 't1', taskName: 'レポート', date: '2026-12-15', startedAt: 1, seconds: 1500, source: 'timer' },
    { id: 's2', taskId: null, taskName: '読書', date: '2026-12-15', startedAt: 2, seconds: 600, source: 'manual' },
  ],
  focusSettings: { focusMinutes: 50, breakMinutes: 10, sound: false },
};

describe('バックアップ', () => {
  it('書き出したファイルを読み込むと、同じデータに戻る', () => {
    const text = JSON.stringify(createBackup(sample));
    const r = parseBackup(text);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toEqual(sample);
    expect(r.exportedAt).not.toBeNull();
  });

  it('ファイル名に日付が入る', () => {
    expect(backupFileName(new Date(2026, 11, 14, 9, 5))).toBe('yarukoto-backup_2026-12-14_0905.json');
  });

  it('JSON でないファイルは読み込まない', () => {
    const r = parseBackup('これはテキストです');
    expect(r.ok).toBe(false);
  });

  it('ほかのアプリのファイルは読み込まない', () => {
    const r = parseBackup(JSON.stringify({ app: 'other', version: 1, data: { tasks: [] } }));
    expect(r).toEqual({ ok: false, error: expect.stringContaining('このアプリのバックアップファイルではありません') });
  });

  it('新しいバージョンで作られたファイルは読み込まない', () => {
    const file = { ...createBackup(sample), version: BACKUP_VERSION + 1 };
    const r = parseBackup(JSON.stringify(file));
    expect(r.ok).toBe(false);
  });

  it('形がおかしいタスクや、タスクのない配置は取り除く', () => {
    const file = createBackup({
      ...sample,
      tasks: [...sample.tasks, { id: 'bad', name: '', hours: 3 } as never, { name: 'idなし', hours: 2 } as never],
      placements: [
        ...sample.placements,
        { id: 'p2', taskId: 'ghost', date: '2026-12-15', slotStart: 13, hours: 3, pinned: false },
        { id: 'p3', taskId: 't1', date: '2026-12-15', slotStart: 10, hours: 1, pinned: false }, // 同じ枠に重複
      ],
    });
    const r = parseBackup(JSON.stringify(file));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.tasks.map((t) => t.id)).toEqual(['t1']);
    expect(r.data.placements.map((p) => p.id)).toEqual(['p1']);
  });

  it('足りない項目は初期値で補う（古い形のデータの引き継ぎ）', () => {
    const r = parseBackup(
      JSON.stringify({
        app: 'task-auto-scheduler',
        version: 1,
        data: { tasks: [{ id: 'x', name: '古いタスク', hours: 2 }] },
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.tasks[0]).toEqual({
      id: 'x',
      name: '古いタスク',
      dailyHours: 2,
      deadline: null,
      priority: 'medium',
      timePref: 'any',
      timeStrict: false,
      memo: '',
      done: false,
      createdAt: 0,
    });
    expect(r.data.settings).toEqual(DEFAULT_SETTINGS);
    expect(r.data.placements).toEqual([]);
    expect(r.data.workOverrides).toEqual({});
    expect(r.data.sessions).toEqual([]);
    expect(r.data.focusSettings).toEqual(DEFAULT_FOCUS);
  });

  it('「合計時間」で登録していた古いタスクは、1日あたりの時間に読み替える', () => {
    const r = parseBackup(
      JSON.stringify({
        app: 'task-auto-scheduler',
        version: 1,
        data: {
          tasks: [
            { id: 'a', name: '合計6時間', mode: 'total', hours: 6, dailyHours: null },
            { id: 'b', name: '合計6時間・1日2時間', mode: 'total', hours: 6, dailyHours: 2 },
            { id: 'c', name: '毎日1時間', mode: 'daily', hours: 1, dailyHours: 1 },
          ],
        },
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.tasks.map((t) => t.dailyHours)).toEqual([3, 2, 1]);
    expect(r.data.tasks[0]).not.toHaveProperty('hours');
    expect(r.data.tasks[0]).not.toHaveProperty('mode');
  });

  it('3時間枠だったころのバックアップは、1時間枠に引き継ぐ', () => {
    const r = parseBackup(
      JSON.stringify({
        app: 'task-auto-scheduler',
        version: 1,
        data: {
          tasks: [{ id: 't', name: '古い', hours: 3 }],
          placements: [{ id: 'p', taskId: 't', date: '2026-12-15', slotStart: 13, hours: 3, pinned: true }],
          settings: { dayStart: 10, dayEnd: 19, workCutoff: 17, workWeekdays: [], blockedSlots: { '1': [13] } },
        },
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.settings.slotLength).toBe(1);
    expect(r.data.settings.blockedSlots).toEqual({ '1': [13, 14, 15] });
    expect(r.data.placements.map((p) => [p.slotStart, p.hours, p.pinned])).toEqual([
      [13, 1, true],
      [14, 1, true],
      [15, 1, true],
    ]);
  });
});
