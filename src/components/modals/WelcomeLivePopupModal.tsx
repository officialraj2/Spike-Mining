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
 * Synthesizes a silky, golden major-9th celebration chime using pure Web Audio API
 * (0 KB download, instant playback, smooth on Android).
 */
function playLuxuryNewYearChime(ctx: AudioContext): void {
  const now = ctx.currentTime + 0.02;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.exponentialRampToValueAtTime(0.22, now + 0.04);
  master.gain.exponentialRampToValueAtTime(0.0001, now + 2.35);
  master.connect(ctx.destination);

  // Shimmering Cmaj9 bell arpeggio with high champagne sparkle
  const notes = [
    { freq: 523.25, offset: 0.0, dur: 1.45, gain: 0.34 },   // C5
    { freq: 659.25, offset: 0.09, dur: 1.45, gain: 0.30 },  // E5
    { freq: 783.99, offset: 0.18, dur: 1.55, gain: 0.28 },  // G5
    { freq: 987.77, offset: 0.28, dur: 1.65, gain: 0.24 },  // B5
    { freq: 1174.66, offset: 0.39, dur: 1.85, gain: 0.22 }, // D6
    { freq: 1567.98, offset: 0.52, dur: 1.75, gain: 0.14 }, // G6 sparkle
  ];

  for (const n of notes) {
    const start = now + n.offset;

    // Warm bell fundamental
    const osc = ctx.createOscillator();
    const noteGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(n.freq, start);
    noteGain.gain.setValueAtTime(0.0001, start);
    noteGain.gain.exponentialRampToValueAtTime(n.gain, start + 0.018);
    noteGain.gain.exponentialRampToValueAtTime(0.0001, start + n.dur);
    osc.connect(noteGain);
    noteGain.connect(master);
    osc.start(start);
    osc.stop(start + n.dur + 0.05);

    // Delicate crystalline harmonic overtone (2x frequency)
    const overtone = ctx.createOscillator();
    const overGain = ctx.createGain();
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(n.freq * 2, start);
    overGain.gain.setValueAtTime(0.0001, start);
    overGain.gain.exponentialRampToValueAtTime(n.gain * 0.16, start + 0.012);
    overGain.gain.exponentialRampToValueAtTime(0.0001, start + n.dur * 0.55);
    overtone.connect(overGain);
    overGain.connect(master);
    overtone.start(start);
    overtone.stop(start + n.dur * 0.6 + 0.05);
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
