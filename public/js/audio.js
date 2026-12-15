// 드론 소리 (파일 없이 직접 만듦)
// - 모터: 톱니파 두 개를 살짝 다른 높이로 겹치고(윙~ 떨림) 걸러서 부드럽게. 스로틀이 셀수록 높고 크게
// - 바람: 잡음을 걸러서 속도가 빠를수록 크게
// 브라우저는 사용자가 화면을 한 번 누르거나 키를 눌러야 소리를 낼 수 있음 → 그때 켬

export function createDroneAudio({ volume = 0.6, motor = true, wind = true, base = 150, range = 260 } = {}) {
  let ctx = null, master, motorGain, windGain, osc1, osc2, osc3, filter, windFilter;
  let started = false;

  function start() {
    if (started) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    started = true;
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);

    // 모터
    motorGain = ctx.createGain();
    motorGain.gain.value = 0;
    filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    filter.Q.value = 0.7;
    osc1 = ctx.createOscillator(); osc1.type = 'sawtooth';
    osc2 = ctx.createOscillator(); osc2.type = 'sawtooth';
    osc3 = ctx.createOscillator(); osc3.type = 'triangle'; // 한 옥타브 위 (날개 소리)
    const g3 = ctx.createGain(); g3.gain.value = 0.35;
    osc1.connect(filter); osc2.connect(filter); osc3.connect(g3); g3.connect(filter);
    filter.connect(motorGain);
    if (motor) motorGain.connect(master);
    osc1.start(); osc2.start(); osc3.start();

    // 바람 (잡음)
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buf; noise.loop = true;
    windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 500;
    windFilter.Q.value = 0.6;
    windGain = ctx.createGain();
    windGain.gain.value = 0;
    noise.connect(windFilter); windFilter.connect(windGain);
    if (wind) windGain.connect(master);
    noise.start();
  }

  // 첫 클릭·키 누름에 소리 켜기
  const unlock = () => start();
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);

  return {
    get ready() { return started && ctx && ctx.state === 'running'; },
    start,
    // 매 장면: throttle01 = 모터 세기(0~1), speed = 속도(m/s)
    update(throttle01, armed, speed) {
      if (!started) return;
      const t = ctx.currentTime;
      const spin = armed ? 0.25 + throttle01 * 0.75 : 0;
      const f = base + range * spin;
      osc1.frequency.setTargetAtTime(f, t, 0.05);
      osc2.frequency.setTargetAtTime(f * 1.012, t, 0.05);
      osc3.frequency.setTargetAtTime(f * 2.01, t, 0.05);
      filter.frequency.setTargetAtTime(500 + spin * 2200, t, 0.08);
      motorGain.gain.setTargetAtTime(armed ? 0.06 + spin * 0.16 : 0, t, armed ? 0.08 : 0.25);
      const w = Math.min(1, speed / 25);
      windGain.gain.setTargetAtTime(w * w * 0.35, t, 0.2);
      windFilter.frequency.setTargetAtTime(350 + w * 900, t, 0.2);
    },
    setVolume(v) { volume = v; if (master) master.gain.value = v; },
  };
}
