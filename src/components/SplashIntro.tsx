import {AnimatePresence, motion} from 'motion/react';
import {useEffect, useState} from 'react';

const APP_LOGO_SRC = '/assets/aistudio/logo-3d-thin-420_12815e56.webp';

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
          className="fixed inset-0 z-[100] w-screen h-screen bg-black flex items-center justify-center overflow-hidden select-none cursor-pointer"
          aria-label="Uygulama açılıyor"
        >
          {/* Ambient neon blue-to-magenta radial aura matching the 3D logo */}
          <motion.div
            initial={{opacity: 0, scale: 0.65}}
            animate={{opacity: [0, 0.9, 0.65], scale: [0.65, 1.15, 1.05]}}
            exit={{opacity: 0, scale: 1.25}}
            transition={{duration: 1.8, ease: [0.16, 1, 0.3, 1]}}
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(59,130,246,0.34)_0%,rgba(217,70,239,0.24)_36%,rgba(0,0,0,0)_72%)]"
          />

          {/* Fullscreen commanding logo animation */}
          <motion.div
            initial={{opacity: 0, scale: 0.72, filter: 'brightness(0.6) blur(8px)'}}
            animate={{
              opacity: 1,
              scale: [0.72, 1.04, 1],
              filter: ['brightness(0.6) blur(8px)', 'brightness(1.18) blur(0px)', 'brightness(1) blur(0px)'],
            }}
            exit={{opacity: 0, scale: 1.12, filter: 'brightness(1.25)'}}
            transition={{duration: 1.05, ease: [0.16, 1, 0.3, 1]}}
            className="relative w-[92vw] h-[86vh] flex items-center justify-center p-4 sm:p-8"
          >
            <img
              src={APP_LOGO_SRC}
              alt="IPTV Smarters Pro"
              draggable={false}
              className="w-full h-full object-contain drop-shadow-[0_0_50px_rgba(168,85,247,0.45)]"
            />
          </motion.div>

          {/* Subtle diagonal light sweep across the fullscreen splash */}
          <motion.div
            initial={{x: '-120%', opacity: 0}}
            animate={{x: '140%', opacity: [0, 0.45, 0]}}
            transition={{duration: 1.1, delay: 0.45, ease: 'easeInOut'}}
            className="pointer-events-none absolute inset-y-0 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/20 to-transparent"
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
