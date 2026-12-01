/** Shared GSAP setup + small React hooks for entrance choreography. */
import { useLayoutEffect, type RefObject } from 'react';
import gsap from 'gsap';
import { Flip } from 'gsap/Flip';

gsap.registerPlugin(Flip);

export const reducedMotion = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

gsap.defaults({ ease: 'power3.out', duration: reducedMotion ? 0.01 : 0.6 });

export { gsap, Flip };

/** Stagger every `[data-reveal]` inside `ref` in on mount (and when `key` changes). */
export function useReveal(ref: RefObject<HTMLElement | null>, key: unknown = null, delay = 0): void {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const ctx = gsap.context(() => {
      const items = root.querySelectorAll('[data-reveal]');
      if (items.length)
        gsap.from(items, {
          y: 28,
          opacity: 0,
          scale: 0.98,
          duration: 0.8,
          stagger: 0.06,
          delay,
          ease: 'power4.out',
          clearProps: 'transform,opacity',
        });
    }, root);
    return () => ctx.revert();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

/** Simple one-element entrance. */
export function useEnter(ref: RefObject<HTMLElement | null>, vars: gsap.TweenVars, key: unknown = null): void {
  useLayoutEffect(() => {
    if (!ref.current) return;
    const tw = gsap.from(ref.current, { ...vars, clearProps: 'transform,opacity,filter' });
    return () => {
      tw.kill();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
