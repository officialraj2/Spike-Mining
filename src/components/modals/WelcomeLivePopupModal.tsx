import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import newYearBonusBg from '../../assets/images/new_year_bonus_bg_1798740613036.jpg';
import {
  DOUBLE_BONUS_PROMO_START_MS,
  DOUBLE_BONUS_PROMO_END_MS,
  formatPromoCountdown,
} from '../../utils/doubleBonusPromo';

interface WelcomeLivePopupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onViewOffer?: () => void;
}

interface SparkleStarConfig {
  top: string;
  left: string;
  size: number;
  delay: string;
  duration: string;
  color: string;
}

const POPUP_SPARKLE_STARS: SparkleStarConfig[] = [
  { top: '7%', left: '14%', size: 18, delay: '0s', duration: '2.1s', color: '#fff4c2' },
  { top: '12%', left: '36%', size: 12, delay: '0.7s', duration: '2.5s', color: '#6bf0ff' },
  { top: '8%', left: '65%', size: 14, delay: '0.3s', duration: '2.3s', color: '#ffe066' },
  { top: '17%', left: '84%', size: 16, delay: '1.1s', duration: '2.2s', color: '#ffffff' },
  { top: '28%', left: '8%', size: 14, delay: '0.5s', duration: '2.4s', color: '#ffd966' },
  { top: '31%', left: '92%', size: 15, delay: '0.9s', duration: '2.0s', color: '#7cf4ff' },
  { top: '69%', left: '5%', size: 12, delay: '1.3s', duration: '2.6s', color: '#ffe680' },
  { top: '71%', left: '94%', size: 13, delay: '0.4s', duration: '2.3s', color: '#fff0a6' },
  { top: '91%', left: '12%', size: 12, delay: '0.8s', duration: '2.5s', color: '#6bf0ff' },
  { top: '93%', left: '88%', size: 13, delay: '1.4s', duration: '2.2s', color: '#ffd447' },
];

const BACKDROP_SPARKS = [
  { left: '6%', bottom: '6%', size: 5, delay: '0s', duration: '3.8s', color: '#ffd966' },
  { left: '15%', bottom: '2%', size: 4, delay: '0.9s', duration: '4.2s', color: '#00f0ff' },
  { left: '25%', bottom: '8%', size: 5, delay: '1.5s', duration: '3.5s', color: '#fff0a6' },
  { left: '38%', bottom: '3%', size: 4, delay: '0.4s', duration: '4.0s', color: '#ffd447' },
  { left: '54%', bottom: '5%', size: 5, delay: '1.1s', duration: '3.6s', color: '#7cf4ff' },
  { left: '68%', bottom: '2%', size: 4, delay: '1.8s', duration: '4.3s', color: '#ffe680' },
  { left: '81%', bottom: '7%', size: 5, delay: '0.6s', duration: '3.7s', color: '#ffffff' },
  { left: '91%', bottom: '4%', size: 4, delay: '1.3s', duration: '4.1s', color: '#ffd966' },
  { left: '4%', bottom: '38%', size: 4, delay: '0.7s', duration: '3.9s', color: '#6bf0ff' },
  { left: '95%', bottom: '44%', size: 5, delay: '1.6s', duration: '3.6s', color: '#ffe066' },
];

const SparkleStar: React.FC<SparkleStarConfig> = ({ top, left, size, delay, duration, color }) => (
  <svg
    aria-hidden="true"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    className="welcome-sparkle-star pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 will-change-transform"
    style={{
      top,
      left,
      animationDelay: delay,
      animationDuration: duration,
    }}
  >
    <path
      d="M12 0L14.3 9.7L24 12L14.3 14.3L12 24L9.7 14.3L0 12L9.7 9.7L12 0Z"
      fill={color}
    />
  </svg>
);

type AudioCtxConstructor = typeof AudioContext;

function createAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: AudioCtxConstructor;
    webkitAudioContext?: AudioCtxConstructor;
  };
  const Ctor = win.AudioContext || win.webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

/**
 * Synthesizes a joyful Diwali / New Year celebration soundscape using pure Web Audio API:
 * - Rising rocket whistles + deep punchy firework booms
 * - Crisp crackling spark showers
 * - Warm stereo-layered crowd clapping / applause
 * - Subtle golden celebration sparkle chime accent
 * (0 KB download, instant playback, cuts off immediately when popup X is clicked.)
 */
function playLuxuryNewYearChime(ctx: AudioContext): void {
  const now = ctx.currentTime + 0.02;
  const totalDuration = 3.85;

  // Dynamics compressor + master gain so fireworks & claps stay punchy and clean on phone speakers
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-16, now);
  compressor.knee.setValueAtTime(18, now);
  compressor.ratio.setValueAtTime(6, now);
  compressor.attack.setValueAtTime(0.005, now);
  compressor.release.setValueAtTime(0.16, now);

  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.linearRampToValueAtTime(0.42, now + 0.05);
  master.gain.setValueAtTime(0.42, now + totalDuration - 0.75);
  master.gain.exponentialRampToValueAtTime(0.0001, now + totalDuration);

  compressor.connect(master);
  master.connect(ctx.destination);

  // Reusable white-noise buffer (1.5s)
  const noiseLen = Math.floor(ctx.sampleRate * 1.5);
  const noiseBuffer = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
  const noiseData = noiseBuffer.getChannelData(0);
  for (let i = 0; i < noiseLen; i++) {
    noiseData[i] = Math.random() * 2 - 1;
  }

  const connectPanned = (node: AudioNode, panVal: number) => {
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, panVal)), now);
      node.connect(panner);
      panner.connect(compressor);
    } else {
      node.connect(compressor);
    }
  };

  // Helper: single firework rocket whistle -> boom -> crackling spark shower
  const triggerFirework = (startOffset: number, pan: number, scale: number) => {
    const whistleStart = now + startOffset;
    const boomTime = whistleStart + 0.24;

    // 1) Quick rocket whoosh/whistle
    const wSrc = ctx.createBufferSource();
    wSrc.buffer = noiseBuffer;
    const wFilter = ctx.createBiquadFilter();
    wFilter.type = 'bandpass';
    wFilter.frequency.setValueAtTime(900, whistleStart);
    wFilter.frequency.exponentialRampToValueAtTime(2800, boomTime);
    wFilter.Q.setValueAtTime(4.5, whistleStart);
    const wGain = ctx.createGain();
    wGain.gain.setValueAtTime(0.0001, whistleStart);
    wGain.gain.linearRampToValueAtTime(0.09 * scale, whistleStart + 0.08);
    wGain.gain.exponentialRampToValueAtTime(0.0001, boomTime);
    wSrc.connect(wFilter);
    wFilter.connect(wGain);
    connectPanned(wGain, pan * 0.6);
    wSrc.start(whistleStart);
    wSrc.stop(boomTime + 0.03);

    // 2) Low punchy firework boom (sub sine drop + low-pass noise blast)
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(145 * (0.9 + Math.random() * 0.2), boomTime);
    sub.frequency.exponentialRampToValueAtTime(34, boomTime + 0.42);
    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.55 * scale, boomTime);
    subGain.gain.exponentialRampToValueAtTime(0.0001, boomTime + 0.48);
    sub.connect(subGain);
    connectPanned(subGain, pan);
    sub.start(boomTime);
    sub.stop(boomTime + 0.52);

    const blast = ctx.createBufferSource();
    blast.buffer = noiseBuffer;
    const bFilter = ctx.createBiquadFilter();
    bFilter.type = 'lowpass';
    bFilter.frequency.setValueAtTime(1900, boomTime);
    bFilter.frequency.exponentialRampToValueAtTime(180, boomTime + 0.65);
    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(0.62 * scale, boomTime);
    bGain.gain.exponentialRampToValueAtTime(0.0001, boomTime + 0.72);
    blast.connect(bFilter);
    bFilter.connect(bGain);
    connectPanned(bGain, pan);
    blast.start(boomTime);
    blast.stop(boomTime + 0.76);

    // 3) Diwali crackling spark shower ("chat-chat-chat")
    const crackleCount = Math.floor(14 * scale);
    for (let i = 0; i < crackleCount; i++) {
      const cTime = boomTime + 0.08 + Math.pow(Math.random(), 0.85) * 0.78;
      const cDur = 0.015 + Math.random() * 0.028;
      const cSrc = ctx.createBufferSource();
      cSrc.buffer = noiseBuffer;
      const cFilter = ctx.createBiquadFilter();
      cFilter.type = 'bandpass';
      cFilter.frequency.setValueAtTime(2200 + Math.random() * 3400, cTime);
      cFilter.Q.setValueAtTime(2.6, cTime);
      const cGain = ctx.createGain();
      const peak = (0.14 + Math.random() * 0.16) * scale;
      cGain.gain.setValueAtTime(peak, cTime);
      cGain.gain.exponentialRampToValueAtTime(0.0001, cTime + cDur);
      cSrc.connect(cFilter);
      cFilter.connect(cGain);
      connectPanned(cGain, Math.max(-0.95, Math.min(0.95, pan + (Math.random() - 0.5) * 0.85)));
      cSrc.start(cTime, Math.random() * 0.5);
      cSrc.stop(cTime + cDur + 0.02);
    }
  };

  // Trigger 3 joyful staggered Diwali fireworks
  triggerFirework(0.02, -0.35, 1.0);
  triggerFirework(0.72, 0.38, 1.08);
  triggerFirework(1.48, -0.1, 1.15);

  // Warm Crowd Clapping / Applause (overlapping crisp hand-claps across stereo field)
  const clapStart = now + 0.32;
  const clapEnd = now + 3.25;
  const clapTotal = 78;
  for (let i = 0; i < clapTotal; i++) {
    const progress = i / clapTotal;
    const t = clapStart + progress * (clapEnd - clapStart) + (Math.random() - 0.5) * 0.045;
    if (t < clapStart) continue;

    // Swell applause up joyfully, hold through peak, then gently fade out
    const env =
      progress < 0.2
        ? progress / 0.2
        : progress > 0.72
        ? Math.max(0.08, (1 - progress) / 0.28)
        : 1.0;

    const clapDur = 0.022 + Math.random() * 0.032;
    const clapSrc = ctx.createBufferSource();
    clapSrc.buffer = noiseBuffer;
    const clapFilter = ctx.createBiquadFilter();
    clapFilter.type = 'bandpass';
    clapFilter.frequency.setValueAtTime(950 + Math.random() * 1450, t);
    clapFilter.Q.setValueAtTime(1.4 + Math.random() * 1.1, t);

    const clapGain = ctx.createGain();
    clapGain.gain.setValueAtTime(0.0001, t);
    clapGain.gain.linearRampToValueAtTime((0.12 + Math.random() * 0.14) * env, t + 0.003);
    clapGain.gain.exponentialRampToValueAtTime(0.0001, t + clapDur);

    clapSrc.connect(clapFilter);
    clapFilter.connect(clapGain);
    connectPanned(clapGain, (Math.random() * 2 - 1) * 0.85);
    clapSrc.start(t, Math.random() * 0.7);
    clapSrc.stop(t + clapDur + 0.02);
  }

  // Cheerful bright celebration shimmer chime right with the opening bursts
  const chimeNotes = [
    { freq: 523.25, offset: 0.26, dur: 0.95, gain: 0.12 },
    { freq: 659.25, offset: 0.36, dur: 0.95, gain: 0.11 },
    { freq: 783.99, offset: 0.46, dur: 1.05, gain: 0.10 },
    { freq: 1046.5, offset: 0.58, dur: 1.25, gain: 0.09 },
  ];
  for (const n of chimeNotes) {
    const start = now + n.offset;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(n.freq, start);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, start);
    ng.gain.exponentialRampToValueAtTime(n.gain, start + 0.015);
    ng.gain.exponentialRampToValueAtTime(0.0001, start + n.dur);
    osc.connect(ng);
    ng.connect(compressor);
    osc.start(start);
    osc.stop(start + n.dur + 0.04);
  }
}

export const WelcomeLivePopupModal: React.FC<WelcomeLivePopupModalProps> = ({
  isOpen,
  onClose,
  onViewOffer,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const hasPlayedRef = useRef<boolean>(false);

  const stopChime = useCallback(() => {
    const ctx = audioCtxRef.current;
    audioCtxRef.current = null;
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {});
    }
  }, []);

  const handleClose = useCallback(() => {
    stopChime();
    onClose();
  }, [stopChime, onClose]);

  const ensureAndPlayChime = useCallback(async (force = false): Promise<boolean> => {
    if (!force && hasPlayedRef.current) return true;
    try {
      let ctx = audioCtxRef.current;
      if (!ctx || ctx.state === 'closed') {
        ctx = createAudioContext();
        audioCtxRef.current = ctx;
      }
      if (!ctx) return false;
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      if (ctx.state !== 'running') {
        return false;
      }
      hasPlayedRef.current = true;
      playLuxuryNewYearChime(ctx);
      return true;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isOpen]);

  // Play luxury chime when popup opens (with automatic first-tap unlock if browser blocks autoplay)
  useEffect(() => {
    if (!isOpen) {
      hasPlayedRef.current = false;
      stopChime();
      return;
    }

    let cancelled = false;
    let cleanupUnlock: (() => void) | null = null;

    const tryPlay = async () => {
      const played = await ensureAndPlayChime(false);
      if (played || cancelled) return;

      const unlockHandler = (ev: Event) => {
        const target = ev.target as HTMLElement | null;
        if (target?.closest('[data-popup-sound-ignore="true"]')) return;
        cleanupUnlock?.();
        cleanupUnlock = null;
        void ensureAndPlayChime(false);
      };

      window.addEventListener('pointerdown', unlockHandler, { passive: true });
      window.addEventListener('keydown', unlockHandler);
      cleanupUnlock = () => {
        window.removeEventListener('pointerdown', unlockHandler);
        window.removeEventListener('keydown', unlockHandler);
      };
    };

    void tryPlay();

    return () => {
      cancelled = true;
      cleanupUnlock?.();
    };
  }, [isOpen, ensureAndPlayChime, stopChime]);

  useEffect(() => {
    return () => {
      stopChime();
    };
  }, [stopChime]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, handleClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const isBeforeStart = nowMs < DOUBLE_BONUS_PROMO_START_MS;
  const isDuringPromo = !isBeforeStart && nowMs <= DOUBLE_BONUS_PROMO_END_MS;
  const countdownLabel = isBeforeStart
    ? 'Offer Starts In'
    : isDuringPromo
    ? 'Offer Ends In'
    : 'Offer Status';
  const countdownValue = isBeforeStart
    ? formatPromoCountdown(DOUBLE_BONUS_PROMO_START_MS - nowMs)
    : isDuringPromo
    ? formatPromoCountdown(DOUBLE_BONUS_PROMO_END_MS - nowMs)
    : 'Ended';

  const handleExploreOffer = () => {
    handleClose();
    onViewOffer?.();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 sm:p-6 bg-[#020814]/85 welcome-backdrop-fade"
      role="dialog"
      aria-modal="true"
      aria-label="New Year Double Bonus Offer — 2X Milestone Rewards"
      onClick={handleClose}
    >
      {/* Floating golden & cyan celebration sparks */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        {BACKDROP_SPARKS.map((spark, idx) => (
          <span
            key={idx}
            className="welcome-floating-spark absolute rounded-full will-change-transform"
            style={{
              left: spark.left,
              bottom: spark.bottom,
              width: `${spark.size}px`,
              height: `${spark.size}px`,
              backgroundColor: spark.color,
              boxShadow: `0 0 8px 1px ${spark.color}`,
              animationDelay: spark.delay,
              animationDuration: spark.duration,
            }}
          />
        ))}
      </div>

      <div
        className="relative w-full max-w-[460px] max-h-[92vh] overflow-y-auto overflow-x-hidden rounded-2xl border-2 border-[#D4AF37]/80 bg-[#040e1a] shadow-[0_0_40px_rgba(212,175,55,0.32),0_0_70px_rgba(0,240,255,0.14)] welcome-popup-enter"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Luxury New Year Background Artwork (no text, razor-sharp typography on top) */}
        <img
          src={newYearBonusBg}
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-90 select-none"
          draggable={false}
        />
        {/* Readability scrim */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(4,14,26,0.25) 0%, rgba(4,14,26,0.72) 48%, rgba(3,10,18,0.88) 100%)',
          }}
        />

        {/* Metallic Top & Bottom Hairline Accents */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-[#fff0b3] to-transparent z-10"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-[#00F0FF]/70 to-transparent z-10"
        />

        {/* Diagonal golden shimmer sheen sweep */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden z-[5]"
        >
          <div className="welcome-sheen-beam absolute -inset-y-1/2 -left-1/3 w-1/3 bg-gradient-to-r from-transparent via-[#fff3c4]/18 to-transparent skew-x-[-22deg] will-change-transform" />
        </div>

        {/* Twinkling celebratory 4-point starburst sparkles */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden z-[6]">
          {POPUP_SPARKLE_STARS.map((star, idx) => (
            <SparkleStar key={idx} {...star} />
          ))}
        </div>

        {/* Corner Medallion Brackets */}
        <div aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 w-3.5 h-3.5 border-t-2 border-l-2 border-[#f3d479]/85 rounded-tl-sm z-10" />
        <div aria-hidden="true" className="pointer-events-none absolute top-2.5 right-2.5 w-3.5 h-3.5 border-t-2 border-r-2 border-[#f3d479]/85 rounded-tr-sm z-10" />
        <div aria-hidden="true" className="pointer-events-none absolute bottom-2.5 left-2.5 w-3.5 h-3.5 border-b-2 border-l-2 border-[#00F0FF]/75 rounded-bl-sm z-10" />
        <div aria-hidden="true" className="pointer-events-none absolute bottom-2.5 right-2.5 w-3.5 h-3.5 border-b-2 border-r-2 border-[#00F0FF]/75 rounded-br-sm z-10" />

        {/* Close (X) Button */}
        <button
          type="button"
          data-popup-sound-ignore="true"
          onClick={handleClose}
          aria-label="Close popup"
          title="Close"
          className="group absolute top-3.5 right-3.5 z-20 flex items-center justify-center w-9 h-9 rounded-full bg-[#061423]/90 hover:bg-[#1a1608] text-[#f6dc88] border border-[#D4AF37]/80 hover:border-[#fff3c4] shadow-[0_0_14px_rgba(212,175,55,0.45)] transition-transform duration-150 hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f6dc88] cursor-pointer"
        >
          <X className="w-4 h-4 stroke-[2.6] transition-transform duration-150 group-hover:rotate-90" />
        </button>

        {/* Main Content */}
        <div className="relative z-10 px-5 sm:px-7 pt-8 pb-6 text-center space-y-5">
          {/* Emblem */}
          <div className="mx-auto w-14 h-14 rounded-2xl bg-gradient-to-br from-[#D4AF37]/30 via-[#D4AF37]/15 to-[#040e1a] border border-[#f6dc88]/70 flex items-center justify-center shadow-[0_0_24px_rgba(212,175,55,0.3)]">
            <span className="material-symbols-outlined text-[30px] text-[#f7da7c]">workspace_premium</span>
          </div>

          {/* Luxury Header */}
          <div className="space-y-1.5">
            <div className="text-[10px] sm:text-[11px] font-headline font-semibold uppercase tracking-[0.26em] text-[#f3d479]">
              New Year 2027 &nbsp;·&nbsp; 1 Jan – 30 Jan IST
            </div>
            <h2 className="text-[28px] sm:text-[34px] font-luxury font-extrabold tracking-[0.04em] leading-tight bg-gradient-to-r from-[#fff8de] via-[#e6c151] to-[#f7da7c] bg-clip-text text-transparent">
              2X Double Bonus
            </h2>
            <p className="text-xs sm:text-[13px] font-body font-medium tracking-[0.04em] text-[#a9d0ef]">
              Limited Time Milestone Offer &nbsp;·&nbsp; New Jan-1+ Joinings Only
            </p>
          </div>

          {/* Level 1 & Level 2 Reward Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
            <div className="rounded-xl bg-[#051525]/92 border border-[#00F0FF]/45 p-3.5 space-y-1.5 shadow-[inset_0_1px_0_rgba(0,240,255,0.18)]">
              <div className="text-[10px] font-headline font-bold uppercase tracking-[0.2em] text-[#6cefff]">
                Level 1 Bonus
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-xs font-headline text-slate-500 line-through tabular-nums">$20</span>
                <span className="text-2xl font-luxury font-bold tracking-[0.03em] bg-gradient-to-b from-[#fff3c4] via-[#e2be53] to-[#c99b26] bg-clip-text text-transparent tabular-nums leading-none">
                  $40
                </span>
                <span className="text-[10px] font-headline font-semibold uppercase tracking-[0.14em] text-[#9fb3c8]">
                  USDT
                </span>
              </div>
              <p className="text-[11.5px] leading-snug text-slate-300 font-body">
                10 active direct joinings within <span className="text-white font-semibold">72 hours</span> of activation.
              </p>
            </div>

            <div className="rounded-xl bg-[#051525]/92 border border-[#D4AF37]/50 p-3.5 space-y-1.5 shadow-[inset_0_1px_0_rgba(212,175,55,0.22)]">
              <div className="text-[10px] font-headline font-bold uppercase tracking-[0.2em] text-[#f3d479]">
                Level 2 Bonus
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-xs font-headline text-slate-500 line-through tabular-nums">$200</span>
                <span className="text-2xl font-luxury font-bold tracking-[0.03em] bg-gradient-to-b from-[#fff3c4] via-[#e2be53] to-[#c99b26] bg-clip-text text-transparent tabular-nums leading-none">
                  $400
                </span>
                <span className="text-[10px] font-headline font-semibold uppercase tracking-[0.14em] text-[#9fb3c8]">
                  USDT
                </span>
              </div>
              <p className="text-[11.5px] leading-snug text-slate-300 font-body">
                100 active Level 2 team partners by <span className="text-white font-semibold">30 Jan 2027 IST</span>.
              </p>
            </div>
          </div>

          {/* Live Countdown Plaque */}
          <div className="rounded-xl bg-[#030d18]/92 border border-[#00F0FF]/40 px-4 py-2.5 flex items-center justify-between gap-3">
            <span className="text-[10px] sm:text-[11px] font-headline font-semibold uppercase tracking-[0.2em] text-slate-300">
              {countdownLabel}
            </span>
            <span className="text-base sm:text-lg font-headline font-bold tracking-[0.06em] text-[#00F0FF] tabular-nums">
              {countdownValue}
            </span>
          </div>

          {/* Actions */}
          <div className="space-y-2 pt-0.5">
            <button
              type="button"
              onClick={handleExploreOffer}
              className="w-full py-3 rounded-xl font-headline font-bold text-sm uppercase tracking-[0.12em] text-[#051220] bg-gradient-to-r from-[#d4af37] via-[#f7dc82] to-[#d4af37] hover:brightness-110 active:scale-[0.99] transition-all shadow-[0_0_24px_rgba(212,175,55,0.35)] cursor-pointer"
            >
              View Offer &amp; Start Building
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="w-full py-1.5 text-xs font-headline font-medium tracking-[0.08em] text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
            >
              Continue to Dashboard
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
