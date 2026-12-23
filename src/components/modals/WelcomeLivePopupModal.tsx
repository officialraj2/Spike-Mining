import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface WelcomeLivePopupModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const POPUP_IMAGE_URL = '/assets/aistudio/26ABEEB1-AA22-4D58-808B-0B110C8B0A89_f69558ff.png';

interface SparkleStarConfig {
  top: string;
  left: string;
  size: number;
  delay: string;
  duration: string;
  color: string;
}

interface FloatingSparkConfig {
  left: string;
  bottom: string;
  size: number;
  delay: string;
  duration: string;
  color: string;
}

const SPARKLE_STARS: SparkleStarConfig[] = [
  { top: '8%', left: '16%', size: 22, delay: '0s', duration: '2.2s', color: '#fff3b0' },
  { top: '14%', left: '34%', size: 16, delay: '0.6s', duration: '2.6s', color: '#6bf0ff' },
  { top: '6%', left: '61%', size: 24, delay: '0.3s', duration: '2.0s', color: '#ffe066' },
  { top: '12%', left: '78%', size: 18, delay: '1.1s', duration: '2.4s', color: '#ffffff' },
  { top: '28%', left: '5%', size: 18, delay: '0.8s', duration: '2.5s', color: '#ffd966' },
  { top: '34%', left: '42%', size: 16, delay: '1.4s', duration: '2.3s', color: '#7cf4ff' },
  { top: '42%', left: '91%', size: 20, delay: '0.2s', duration: '2.1s', color: '#ffe680' },
  { top: '62%', left: '11%', size: 15, delay: '1.0s', duration: '2.7s', color: '#70f3ff' },
  { top: '58%', left: '84%', size: 22, delay: '0.5s', duration: '2.2s', color: '#fff0a6' },
  { top: '76%', left: '31%', size: 20, delay: '1.3s', duration: '2.4s', color: '#ffe066' },
  { top: '88%', left: '56%', size: 17, delay: '0.7s', duration: '2.5s', color: '#ffffff' },
  { top: '82%', left: '92%', size: 18, delay: '1.6s', duration: '2.3s', color: '#ffd447' },
];

const FLOATING_SPARKS: FloatingSparkConfig[] = [
  { left: '4%', bottom: '8%', size: 5, delay: '0s', duration: '3.6s', color: '#ffd966' },
  { left: '11%', bottom: '2%', size: 4, delay: '0.8s', duration: '4.1s', color: '#00f0ff' },
  { left: '19%', bottom: '5%', size: 6, delay: '1.4s', duration: '3.4s', color: '#ffe680' },
  { left: '28%', bottom: '1%', size: 4, delay: '0.3s', duration: '3.9s', color: '#ffffff' },
  { left: '38%', bottom: '4%', size: 5, delay: '1.9s', duration: '3.7s', color: '#ffd447' },
  { left: '49%', bottom: '2%', size: 4, delay: '0.6s', duration: '4.3s', color: '#5cf2ff' },
  { left: '60%', bottom: '6%', size: 6, delay: '1.2s', duration: '3.5s', color: '#ffe066' },
  { left: '70%', bottom: '1%', size: 4, delay: '2.1s', duration: '4.0s', color: '#ffd966' },
  { left: '79%', bottom: '5%', size: 5, delay: '0.4s', duration: '3.8s', color: '#7cf4ff' },
  { left: '87%', bottom: '3%', size: 6, delay: '1.7s', duration: '3.6s', color: '#fff0a6' },
  { left: '94%', bottom: '9%', size: 4, delay: '0.9s', duration: '4.2s', color: '#ffd447' },
  { left: '2%', bottom: '38%', size: 5, delay: '1.1s', duration: '3.5s', color: '#6bf0ff' },
  { left: '97%', bottom: '42%', size: 5, delay: '0.5s', duration: '3.7s', color: '#ffe680' },
  { left: '53%', bottom: '14%', size: 5, delay: '2.4s', duration: '3.2s', color: '#ffffff' },
];

const SparkleStar: React.FC<SparkleStarConfig> = ({ top, left, size, delay, duration, color }) => (
  <svg
    aria-hidden="true"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    className="welcome-sparkle-star pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
    style={{
      top,
      left,
      animationDelay: delay,
      animationDuration: duration,
      filter: `drop-shadow(0 0 8px ${color})`,
    }}
  >
    <path
      d="M12 0L14.3 9.7L24 12L14.3 14.3L12 24L9.7 14.3L0 12L9.7 9.7L12 0Z"
      fill={color}
    />
  </svg>
);

export const WelcomeLivePopupModal: React.FC<WelcomeLivePopupModalProps> = ({ isOpen, onClose }) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 sm:p-6 bg-[#020814]/82 backdrop-blur-md welcome-backdrop-fade"
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to SPIKE Family — We are LIVE"
      onClick={onClose}
    >
      {/* Floating celebration sparks across full viewport */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        {FLOATING_SPARKS.map((spark, idx) => (
          <span
            key={idx}
            className="welcome-floating-spark absolute rounded-full"
            style={{
              left: spark.left,
              bottom: spark.bottom,
              width: `${spark.size}px`,
              height: `${spark.size}px`,
              backgroundColor: spark.color,
              boxShadow: `0 0 10px 2px ${spark.color}`,
              animationDelay: spark.delay,
              animationDuration: spark.duration,
            }}
          />
        ))}
      </div>

      {/* Aspect-locked popup container so artwork, glow, sparkles, and X button stay perfectly aligned on every laptop/desktop/mobile screen */}
      <div
        className="relative w-[min(92vw,580px,calc(88vh*0.8003))] aspect-[1122/1402] shrink-0 welcome-popup-enter"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Outer animated golden-cyan sparkling aura */}
        <div
          aria-hidden="true"
          className="welcome-outer-halo pointer-events-none absolute -inset-2.5 rounded-[26px] bg-gradient-to-r from-[#d4af37]/65 via-[#00f0ff]/60 to-[#ffd966]/70 blur-xl"
        />

        {/* Framed Banner Container */}
        <div className="relative w-full h-full overflow-hidden rounded-2xl border-2 border-[#f6c453]/90 bg-[#050d1c] shadow-[0_0_45px_rgba(246,196,83,0.45),0_0_85px_rgba(0,240,255,0.28)]">
          {!imgError ? (
            <img
              src={POPUP_IMAGE_URL}
              alt="SPIKE Christmas Offer is Live — Congratulations! We are Live with Attractive Bonuses! Stay Connected for More Updates & Special Offers."
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="block w-full h-full object-cover select-none"
              draggable={false}
            />
          ) : (
            <div className="flex flex-col items-center justify-center w-full h-full px-8 py-12 text-center bg-gradient-to-br from-[#07152e] via-[#0a1c3b] to-[#040c1a]">
              <h2 className="font-headline text-3xl sm:text-4xl font-extrabold text-[#ffd966] mb-2">
                Congratulations!
              </h2>
              <p className="font-body text-base sm:text-lg text-white/90 mb-5">
                You are now a part of the <span className="font-bold text-[#ffd966]">SPIKE Family!</span>
              </p>
              <div className="px-6 py-2.5 rounded-lg bg-gradient-to-r from-red-700 via-red-600 to-red-700 border border-white/40 text-white font-headline font-extrabold text-xl tracking-wide mb-3">
                We are <span className="text-[#ffe066]">LIVE</span>
              </div>
              <p className="font-headline text-lg font-bold text-[#ffe066] mb-4">
                with Instant Bonus
              </p>
              <p className="font-body text-sm text-slate-200">
                Stay Connected For More Updates..
              </p>
            </div>
          )}

          {/* Shimmering diagonal light sheen sweep */}
          <div
            aria-hidden="true"
            className="welcome-sheen-layer pointer-events-none absolute inset-0 overflow-hidden"
          >
            <div className="welcome-sheen-beam absolute -inset-y-1/2 -left-1/3 w-1/3 bg-gradient-to-r from-transparent via-white/30 to-transparent skew-x-[-22deg]" />
          </div>

          {/* Twinkling 4-point sparkle stars across the banner */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            {SPARKLE_STARS.map((star, idx) => (
              <SparkleStar key={idx} {...star} />
            ))}
          </div>

          {/* Interactive Cut / Cross (X) Button aligned right over the banner's top-right corner */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close popup"
            title="Close"
            className="group absolute top-[2%] right-[1.7%] z-20 flex items-center justify-center min-w-[38px] min-h-[38px] w-[6.8%] aspect-square rounded-full bg-[#090d14]/95 hover:bg-[#1e1504] text-white border-2 border-[#f6c453] hover:border-[#fff0a6] shadow-[0_0_18px_rgba(246,196,83,0.85)] hover:shadow-[0_0_26px_rgba(255,224,102,1)] transition-transform duration-150 hover:scale-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffe066] cursor-pointer"
          >
            <X className="w-5 h-5 sm:w-6 sm:h-6 stroke-[2.8] transition-transform duration-150 group-hover:rotate-90" />
          </button>
        </div>

        {/* Sparkling starburst particles peeking just around outer top/bottom frame corners */}
        <div aria-hidden="true" className="pointer-events-none absolute -top-3 -left-3">
          <SparkleStar top="50%" left="50%" size={28} delay="0.2s" duration="2.1s" color="#ffe066" />
        </div>
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-3 -right-3">
          <SparkleStar top="50%" left="50%" size={28} delay="0.9s" duration="2.3s" color="#6bf0ff" />
        </div>
      </div>
    </div>,
    document.body
  );
};

