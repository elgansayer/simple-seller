import { useEffect, useRef } from 'react';

interface ConfettiBurstProps {
  triggerKey: string | number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  aspect: number;
  color: string;
  rotation: number;
  vRot: number;
  shape: 'rect' | 'circle' | 'ribbon';
  alpha: number;
}

const PALETTE = [
  '#14532D', // British racing green
  '#16A34A', // Leaf green
  '#D97706', // Warm gold
  '#F59E0B', // Bright amber
  '#2563EB', // Royal blue
  '#E11D48', // Festive crimson
  '#10B981', // Emerald
];

export function ConfettiBurst({ triggerKey }: ConfettiBurstProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!triggerKey) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const w = window.innerWidth;
    const h = window.innerHeight;
    const particles: Particle[] = [];
    const total = w < 640 ? 75 : 120;

    // Dual-cannon burst from left and right upper-mid edges + gentle center crown
    for (let i = 0; i < total; i += 1) {
      const group = i % 3;
      const originX = group === 0 ? w * 0.12 : group === 1 ? w * 0.88 : w * 0.5;
      const originY = group === 2 ? h * 0.22 : h * 0.42;

      const baseAngle =
        group === 0
          ? -Math.PI * 0.34
          : group === 1
            ? -Math.PI * 0.66
            : -Math.PI * 0.5;
      const spread = group === 2 ? Math.PI * 0.85 : Math.PI * 0.42;
      const angle = baseAngle + (Math.random() - 0.5) * spread;
      const speed = (group === 2 ? 4.5 : 8.5) + Math.random() * 8.5;

      const shapes: Particle['shape'][] = ['rect', 'ribbon', 'circle'];
      particles.push({
        x: originX,
        y: originY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 2,
        size: 6 + Math.random() * 6,
        aspect: 0.45 + Math.random() * 0.9,
        color: PALETTE[i % PALETTE.length],
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.24,
        shape: shapes[i % shapes.length],
        alpha: 1,
      });
    }

    let rafId = 0;
    const start = performance.now();
    const durationMs = 3400;

    const tick = (now: number) => {
      const elapsed = now - start;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      let alive = false;
      for (const p of particles) {
        p.vx *= 0.986;
        p.vy = p.vy * 0.988 + 0.24; // smooth gravity
        p.x += p.vx;
        p.y += p.vy;
        p.rotation += p.vRot;

        if (elapsed > durationMs * 0.6) {
          p.alpha = Math.max(0, 1 - (elapsed - durationMs * 0.6) / (durationMs * 0.4));
        }

        if (p.alpha > 0.01 && p.y < window.innerHeight + 40) {
          alive = true;
          ctx.save();
          ctx.globalAlpha = p.alpha;
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rotation);
          ctx.fillStyle = p.color;

          if (p.shape === 'circle') {
            ctx.beginPath();
            ctx.arc(0, 0, p.size * 0.42, 0, Math.PI * 2);
            ctx.fill();
          } else if (p.shape === 'ribbon') {
            ctx.fillRect(-p.size * 0.75, -p.size * 0.22, p.size * 1.5, p.size * 0.44);
          } else {
            ctx.fillRect(
              -p.size * 0.5,
              -p.size * 0.5 * p.aspect,
              p.size,
              p.size * p.aspect,
            );
          }
          ctx.restore();
        }
      }

      if (alive && elapsed < durationMs) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [triggerKey]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-50"
    />
  );
}
