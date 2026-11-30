// Close feedback adapted from Tab Out by Zara Zhang (MIT).
const confettiColors = ['#c8713a', '#e8a070', '#5a7a62', '#8aaa92', '#5a6b7a', '#8a9baa', '#d4b896', '#b35a5a'];

export function playCloseFeedback(bounds: DOMRect[]) {
  try {
    const context = new AudioContext();
    const duration = 0.25;
    const start = context.currentTime;
    const buffer = context.createBuffer(1, context.sampleRate * duration, context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      const position = i / data.length;
      const envelope = position < 0.1 ? position / 0.1 : Math.pow((1 - position) / 0.9, 1.5);
      data[i] = (Math.random() * 2 - 1) * envelope;
    }

    const source = context.createBufferSource();
    source.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 2;
    filter.frequency.setValueAtTime(4000, start);
    filter.frequency.exponentialRampToValueAtTime(400, start + duration);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.15, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    source.connect(filter).connect(gain).connect(context.destination);
    source.start(start);
    window.setTimeout(() => void context.close().catch(() => undefined), 500);
  } catch {
    // Closing still works when audio is unavailable.
  }

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const { left, top, width, height } of bounds) {
    if (top + height < 0 || top > window.innerHeight) continue;
    for (let i = 0; i < 17; i++) {
      const particle = document.createElement('i');
      const size = 5 + Math.random() * 6;
      const angle = Math.random() * Math.PI * 2;
      const speed = 60 + Math.random() * 120;
      const x = Math.cos(angle) * speed;
      const y = Math.sin(angle) * speed - 40;
      Object.assign(particle.style, {
        position: 'fixed', left: left + width / 2 + 'px', top: top + height / 2 + 'px',
        width: size + 'px', height: size + 'px', borderRadius: Math.random() > 0.5 ? '50%' : '2px',
        background: confettiColors[i % confettiColors.length], pointerEvents: 'none', zIndex: '90',
      });
      document.body.append(particle);
      const frames = [
        { transform: 'translate(-50%, -50%)', opacity: 1 },
        { transform: 'translate(' + x * 0.5 + 'px, ' + y * 0.5 + 'px) rotate(90deg)', opacity: 1, offset: 0.5 },
        { transform: 'translate(' + x + 'px, ' + (y + 30) + 'px) rotate(180deg)', opacity: 0 },
      ];
      const remove = () => particle.remove();
      void particle.animate(frames, 700 + Math.random() * 200).finished.then(remove, remove);
    }
  }
}
