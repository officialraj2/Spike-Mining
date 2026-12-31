import React, { useEffect, useRef } from 'react';
import christmasEmeraldBackdrop from '../assets/images/spike_christmas_emerald_backdrop_1797016809565.jpg';

interface ChristmasDashboardBackgroundProps {
  /** Use absolute positioning when rendered inside the Mobile Simulator frame */
  contained?: boolean;
}

interface Snowflake {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  driftAmp: number;
  driftFreq: number;
  phase: number;
  opacity: number;
  rotation: number;
  rotationSpeed: number;
  kind: 'crystal' | 'orb' | 'mist';
  isWarmGlint: boolean;
}

function drawCrystalSnowflake(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  rotation: number,
  opacity: number,
  isWarmGlint: boolean
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.strokeStyle = isWarmGlint
    ? `rgba(255, 244, 214, ${opacity})`
    : `rgba(240, 250, 255, ${opacity})`;
  ctx.lineWidth = Math.max(0.9, r * 0.17);
  ctx.lineCap = 'round';
  ctx.shadowColor = isWarmGlint
    ? `rgba(253, 224, 138, ${opacity * 0.65})`
    : `rgba(186, 238, 255, ${opacity * 0.7})`;
  ctx.shadowBlur = r * 1.1;

  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -r);
    // Tiny crystal side branches
    ctx.moveTo(0, -r * 0.55);
    ctx.lineTo(-r * 0.28, -r * 0.78);
    ctx.moveTo(0, -r * 0.55);
    ctx.lineTo(r * 0.28, -r * 0.78);
    ctx.stroke();
  }
  ctx.restore();
}

export const ChristmasDashboardBackground: React.FC<ChristmasDashboardBackgroundProps> = ({
  contained = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let flakes: Snowflake[] = [];
    let rafId: number | null = null;
    let lastTime = performance.now();

    const createFlake = (randomY: boolean): Snowflake => {
      const roll = Math.random();
      let kind: Snowflake['kind'] = 'orb';
      let radius = 3.2;
      let speedY = 30;
      let opacity = 0.78;

      if (roll < 0.22) {
        // Crisp slowly rotating 6-point crystalline snowflakes
        kind = 'crystal';
        radius = 4.8 + Math.random() * 4.0;
        speedY = 22 + Math.random() * 16; // Dreamy slow-motion fall (22-38 px/s)
        opacity = 0.68 + Math.random() * 0.27;
      } else if (roll < 0.72) {
        // Bright soft luminous winter snowflakes
        kind = 'orb';
        radius = 2.4 + Math.random() * 2.8;
        speedY = 26 + Math.random() * 22; // Slow-motion fall (26-48 px/s)
        opacity = 0.62 + Math.random() * 0.32;
      } else {
        // Gentle background winter snow mist
        kind = 'mist';
        radius = 1.4 + Math.random() * 1.1;
        speedY = 16 + Math.random() * 12; // Ultra-slow far depth (16-28 px/s)
        opacity = 0.45 + Math.random() * 0.3;
      }

      return {
        x: Math.random() * (width || 1280),
        y: randomY ? Math.random() * (height || 800) : -radius * 3 - Math.random() * 50,
        radius,
        speedY,
        driftAmp: 16 + Math.random() * (kind === 'crystal' ? 28 : 20),
        driftFreq: 0.35 + Math.random() * 0.45,
        phase: Math.random() * Math.PI * 2,
        opacity,
        rotation: Math.random() * Math.PI * 2,
        rotationSpeed: (Math.random() - 0.5) * 0.55,
        kind,
        isWarmGlint: Math.random() < 0.16,
      };
    };

    const resize = () => {
      const rect = contained
        ? container.getBoundingClientRect()
        : { width: window.innerWidth, height: window.innerHeight };

      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const isMobileOrLowPower =
        window.innerWidth <= 768 ||
        (typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 4);
      const targetCount = contained
        ? (isMobileOrLowPower ? 18 : 42)
        : isMobileOrLowPower
        ? Math.min(34, Math.max(20, Math.floor((width * height) / 26000)))
        : Math.min(90, Math.max(55, Math.floor((width * height) / 14500)));

      if (flakes.length === 0) {
        flakes = Array.from({ length: targetCount }, () => createFlake(true));
      } else if (flakes.length < targetCount) {
        while (flakes.length < targetCount) flakes.push(createFlake(true));
      } else if (flakes.length > targetCount) {
        flakes.length = targetCount;
      }
    };

    const drawFrame = (now: number, dtSeconds: number) => {
      ctx.clearRect(0, 0, width, height);
      const tSec = now * 0.001;

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.y += f.speedY * dtSeconds;
        f.x += Math.sin(tSec * f.driftFreq + f.phase) * f.driftAmp * dtSeconds * 0.75;
        // Soft natural winter breeze
        f.x += (f.kind === 'crystal' ? 6 : f.kind === 'orb' ? 4 : 2) * dtSeconds;
        f.rotation += f.rotationSpeed * dtSeconds;

        if (f.y - f.radius * 3 > height) {
          flakes[i] = createFlake(false);
          continue;
        }
        if (f.x > width + f.radius * 4) {
          f.x = -f.radius * 3;
        } else if (f.x < -f.radius * 4) {
          f.x = width + f.radius * 3;
        }

        if (f.kind === 'crystal') {
          drawCrystalSnowflake(ctx, f.x, f.y, f.radius, f.rotation, f.opacity, f.isWarmGlint);
        } else if (f.kind === 'orb') {
          const glowR = f.radius * 1.9;
          const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, glowR);
          if (f.isWarmGlint) {
            grad.addColorStop(0, `rgba(255, 248, 225, ${f.opacity})`);
            grad.addColorStop(0.45, `rgba(253, 224, 152, ${f.opacity * 0.6})`);
            grad.addColorStop(1, 'rgba(253, 224, 152, 0)');
          } else {
            grad.addColorStop(0, `rgba(255, 255, 255, ${f.opacity})`);
            grad.addColorStop(0.48, `rgba(220, 245, 255, ${f.opacity * 0.62})`);
            grad.addColorStop(1, 'rgba(220, 245, 255, 0)');
          }
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(f.x, f.y, glowR, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = f.isWarmGlint
            ? `rgba(255, 238, 188, ${f.opacity})`
            : `rgba(245, 252, 255, ${f.opacity})`;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    resize();

    let lastRenderAt = 0;
    const tick = (now: number) => {
      if (document.hidden) {
        lastTime = now;
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      const isMobile = window.innerWidth <= 768;
      // Throttle mobile/Android snowfall to ~30fps to prevent overheating & UI stutter
      if (isMobile && now - lastRenderAt < 33) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      lastRenderAt = now;
      // Clamp dt so tab-switching never causes snowflakes to jump
      const dt = Math.min(0.06, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      drawFrame(now, dt);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    let resizeObserver: ResizeObserver | null = null;
    if (contained && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => resize());
      resizeObserver.observe(container);
    } else {
      window.addEventListener('resize', resize);
    }

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (resizeObserver) resizeObserver.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, [contained]);

  const positionClass = contained ? 'absolute inset-0' : 'fixed inset-0';

  return (
    <>
      {/* Layer 1: Option A Deep Emerald + Gold Christmas Wallpaper with Measured Readability Scrim */}
      <div
        ref={containerRef}
        aria-hidden="true"
        className={`${positionClass} pointer-events-none overflow-hidden z-0 select-none bg-[#031510]`}
      >
        <img
          src={christmasEmeraldBackdrop}
          alt=""
          className="w-full h-full object-cover object-top opacity-90"
          decoding="async"
        />
        {/* Measured emerald-dark scrim keeps dashboard cards, numbers & tables crisp */}
        <div className="absolute inset-0 bg-gradient-to-b from-[#031410]/25 via-[#031612]/50 to-[#031410]/80" />
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 68% 60% at 50% 48%, rgba(3, 21, 16, 0.42) 0%, rgba(3, 18, 14, 0.14) 70%, rgba(2, 14, 11, 0.35) 100%)',
          }}
        />
      </div>

      {/* Layer 2: Crisp Slow-Motion Snowfall Overlay (above cards/header, below modals, strictly pointer-events-none) */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className={`${positionClass} pointer-events-none z-[45] select-none`}
      />
    </>
  );
};

// Shared frosty snow-white border & shadow utilities (applied ONLY when Christmas Theme is ON; 100% reverted when OFF)
export const CHRISTMAS_SNOW_CARD_CLASS =
  'border-white/80 shadow-[0_0_24px_rgba(255,255,255,0.22),0_10px_28px_rgba(255,255,255,0.12)]';

export const CHRISTMAS_SNOW_SUBCARD_CLASS =
  'bg-[#07131e]/70 backdrop-blur-sm border-white/45 shadow-[0_0_14px_rgba(255,255,255,0.12)]';

// User-provided 3 Christmas box artwork assets (cycled 1st -> 2nd -> 3rd -> 1st across dashboard cards)
export const CHRISTMAS_CARD_IMAGES = [
  {
    src: '/assets/aistudio/cbc24e72e16bc21fa5d10d1c5613c039_dc9afa16.jpg',
    position: 'object-[50%_38%]',
    scrimClass: 'from-[#1a0408]/62 via-[#120408]/54 to-[#090205]/76',
  },
  {
    src: '/assets/aistudio/8948b40f9964503ac4935d15f2a2d7d0_188590be.jpg',
    position: 'object-[50%_58%]',
    scrimClass: 'from-[#041b19]/64 via-[#05191a]/54 to-[#031214]/76',
  },
  {
    src: '/assets/aistudio/download_5cc9d1bf.jpeg',
    position: 'object-[50%_40%]',
    scrimClass: 'from-[#170409]/62 via-[#110409]/52 to-[#090206]/76',
  },
] as const;

interface ChristmasCardBackdropProps {
  /** Controlled by single seasonal switch — returns null when OFF for 100% clean revert */
  enabled?: boolean;
  /** Zero-based card order so images strictly cycle 1st -> 2nd -> 3rd -> 1st */
  index: number;
  /** Optional custom object-position override for wide vs tall cards */
  objectPosition?: string;
}

export const ChristmasCardBackdrop: React.FC<ChristmasCardBackdropProps> = ({
  enabled = false,
  index,
  objectPosition,
}) => {
  if (!enabled) return null;

  const variant = CHRISTMAS_CARD_IMAGES[((index % 3) + 3) % 3];

  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 pointer-events-none select-none overflow-hidden rounded-[inherit] z-0"
    >
      <img
        src={variant.src}
        alt=""
        loading="lazy"
        decoding="async"
        className={`w-full h-full object-cover ${objectPosition || variant.position} opacity-85 transition-transform duration-700`}
      />
      <div className={`absolute inset-0 bg-gradient-to-br ${variant.scrimClass}`} />
      {/* Subtle snowy top frost rim & soft white inner aura */}
      <div
        className="absolute inset-0 rounded-[inherit]"
        style={{
          boxShadow:
            'inset 0 1.5px 0 rgba(255, 255, 255, 0.65), inset 0 0 22px rgba(255, 255, 255, 0.12)',
        }}
      />
    </div>
  );
};

