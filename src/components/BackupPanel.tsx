import { useRef, useState, type ChangeEvent } from 'react';
import { backupFileName, createBackup, parseBackup, type BackupData } from '../backup';

interface Props {
  data: BackupData;
  lastBackupAt: string | null;
  onExported: () => void;
  onImport: (data: BackupData) => void;
}

/** スマホ（指で操作する端末）か */
const isTouchDevice = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function daysSince(iso: string | null, now: Date = new Date()): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.floor((now.getTime() - t) / 86_400_000);
}

export default function BackupPanel({ data, lastBackupAt, onExported, onImport }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const exportBackup = async () => {
    setMessage(null);
    const now = new Date();
    const json = JSON.stringify(createBackup(data, now), null, 2);
    const name = backupFileName(now);
    const file = new File([json], name, { type: 'application/json' });

    // スマホでは共有メニュー（「ファイルに保存」・LINE・Google ドライブなど）を使う
    if (isTouchDevice() && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'やることスケジューラーのバックアップ' });
        onExported();
        setMessage({ kind: 'ok', text: 'バックアップを保存しました。' });
      } catch (e) {
        if ((e as Error).name !== 'AbortError') {
          setMessage({ kind: 'error', text: '保存できませんでした。もう一度お試しください。' });
        }
      }
      return;
    }

    // PC ではファイルとしてダウンロード
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    onExported();
    setMessage({ kind: 'ok', text: `「${name}」をダウンロードしました。` });
  };

  const importBackup = async (e: ChangeEvent<HTMLInputElement>) => {
    setMessage(null);
    const file = e.target.files?.[0];
    e.target.value = ''; // 同じファイルをもう一度選べるように
    if (!file) return;

    let text: string;
    try {
      text = await file.text();
    } catch {
      setMessage({ kind: 'error', text: 'ファイルを開けませんでした。' });
      return;
    }
    const r = parseBackup(text);
    if (!r.ok) {
      setMessage({ kind: 'error', text: r.error });
      return;
    }
    const when = r.exportedAt ? `（${formatDateTime(r.exportedAt)} に保存）` : '';
    const ok = window.confirm(
      `バックアップ${when}を読み込みます。\nタスク ${r.data.tasks.length} 件\n\n今のデータはすべて置き換えられます。よろしいですか？`,
    );
    if (!ok) return;
    onImport(r.data);
    setMessage({ kind: 'ok', text: `読み込みました（タスク ${r.data.tasks.length} 件）。` });
  };

  const days = daysSince(lastBackupAt);

  return (
    <section className="card backup">
      <h2>データのバックアップ</h2>
      <p className="hint">
        データはこの端末のブラウザの中だけに保存されています。機種変更や、うっかり消してしまったときのために、ときどきバックアップしてください。
      </p>
      <p className={`backup-status${days === null || days >= 14 ? ' stale' : ''}`}>
        {lastBackupAt
          ? `最後のバックアップ：${formatDateTime(lastBackupAt)}（${days === 0 ? '今日' : `${days}日前`}）`
          : 'まだバックアップしていません'}
      </p>

      <div className="buttons">
        <button type="button" className="primary" onClick={exportBackup}>
          💾 バックアップを保存
        </button>
        <button type="button" onClick={() => fileInput.current?.click()}>
          📂 バックアップから復元
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          onChange={importBackup}
          hidden
        />
      </div>

      {message && <p className={message.kind === 'ok' ? 'backup-ok' : 'form-error'}>{message.text}</p>}

      <details className="backup-help">
        <summary>保存先のおすすめ</summary>
        <ul>
          <li>iPhone：共有メニューの「"ファイル"に保存」→「iCloud Drive」</li>
          <li>Android：共有メニューから「ドライブ」（Google ドライブ）</li>
          <li>PC：ダウンロードされたファイルを、OneDrive などに移しておく</li>
        </ul>
        <p>復元するときは「バックアップから復元」を押して、保存したファイルを選んでください。</p>
      </details>
    </section>
  );
}
