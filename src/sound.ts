// お知らせの音とバイブ（音のファイルは使わず、ブラウザで音を作る）

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AC =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  if (!audioCtx) audioCtx = new AC();
  return audioCtx;
}

/**
 * スマホでは、ボタンを押したときに一度音の準備をしておかないと、あとで音が鳴らない。
 * スタートボタンを押したときに呼ぶ。
 */
export function unlockAudio(): void {
  const c = getCtx();
  if (!c) return;
  if (c.state === 'suspended') void c.resume();
  const o = c.createOscillator();
  const g = c.createGain();
  g.gain.value = 0;
  o.connect(g);
  g.connect(c.destination);
  o.start();
  o.stop(c.currentTime + 0.02);
}

/** 集中おわり＝「ピロピロ」、休憩おわり＝「ドミソ」 */
export function playChime(kind: 'focus' | 'break'): void {
  const c = getCtx();
  if (!c) return;
  void c.resume();
  const notes = kind === 'focus' ? [880, 660, 880, 660, 880, 660] : [523, 659, 784, 1047];
  notes.forEach((freq, i) => {
    const t = c.currentTime + 0.05 + i * 0.3;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    o.connect(g);
    g.connect(c.destination);
    o.start(t);
    o.stop(t + 0.3);
  });
}

/** Android ではバイブも鳴らす（iPhone は非対応） */
export function vibrate(): void {
  try {
    navigator.vibrate?.([300, 150, 300, 150, 300]);
  } catch {
    // 非対応なら何もしない
  }
}
