import {AnimatePresence, motion} from 'motion/react';
import {useEffect, useState} from 'react';

const APP_LOGO_SRC = '/assets/gncrtv-logo.png?v=2';

interface SplashIntroProps {
  onComplete: () => void;
}

export function SplashIntro({onComplete}: SplashIntroProps) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const holdMs = prefersReduced ? 600 : 2100;
    const hideTimer = window.setTimeout(() => {
      setVisible(false);
    }, holdMs);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') {
        setVisible(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(hideTimer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  return (
    <AnimatePresence onExitComplete={onComplete}>
      {visible && (
        <motion.div
          key="smarters-splash"
          initial={{opacity: 1}}
          animate={{opacity: 1}}
          exit={{opacity: 0}}
          transition={{duration: 0.45, ease: [0.16, 1, 0.3, 1]}}
          onClick={() => setVisible(false)}
          className="fixed inset-0 z-[100] w-screen h-screen bg-[#071216]/85 backdrop-blur-xl flex items-center justify-center overflow-hidden select-none cursor-pointer"
          aria-label="Uygulama açılıyor"
        >
          {/* Calm slate-teal and warm champagne-gold radial aura matching GncrTv */}
          <motion.div
            initial={{opacity: 0, scale: 0.72}}
            animate={{opacity: [0, 0.9, 0.65], scale: [0.72, 1.12, 1.04]}}
            exit={{opacity: 0, scale: 1.2}}
            transition={{duration: 1.8, ease: [0.16, 1, 0.3, 1]}}
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(52,120,136,0.34)_0%,rgba(212,180,124,0.16)_36%,rgba(0,0,0,0)_72%)]"
          />

          {/* Fullscreen commanding transparent GncrTv logo animation */}
          <motion.div
            initial={{opacity: 0, scale: 0.78, filter: 'brightness(0.75) blur(6px)'}}
            animate={{
              opacity: 1,
              scale: [0.78, 1.03, 1],
              filter: ['brightness(0.75) blur(6px)', 'brightness(1.12) blur(0px)', 'brightness(1) blur(0px)'],
            }}
            exit={{opacity: 0, scale: 1.1, filter: 'brightness(1.15)'}}
            transition={{duration: 1.05, ease: [0.16, 1, 0.3, 1]}}
            className="relative w-[70vw] max-w-xl h-[54vh] flex items-center justify-center p-4 sm:p-8 bg-transparent"
          >
            <img
              src={APP_LOGO_SRC}
              alt="GncrTv"
              draggable={false}
              className="w-full h-full object-contain bg-transparent drop-shadow-[0_0_32px_rgba(212,180,124,0.28)]"
            />
          </motion.div>

          {/* Subtle warm champagne diagonal light sweep across the splash */}
          <motion.div
            initial={{x: '-120%', opacity: 0}}
            animate={{x: '140%', opacity: [0, 0.3, 0]}}
            transition={{duration: 1.1, delay: 0.45, ease: 'easeInOut'}}
            className="pointer-events-none absolute inset-y-0 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-[#D4B47C]/15 to-transparent"
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
