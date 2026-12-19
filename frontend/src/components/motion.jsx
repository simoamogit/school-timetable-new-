import { motion, AnimatePresence } from 'framer-motion';

export const EASE_OUT = [0.22, 1, 0.36, 1];
export const EASE_IN_OUT = [0.4, 0, 0.2, 1];

export const SPRING_SNAPPY = {
  type: 'spring',
  stiffness: 460,
  damping: 34,
  mass: 0.7,
};

export const SPRING_SHEET = {
  type: 'spring',
  stiffness: 380,
  damping: 35,
  mass: 0.85,
};

export const SPRING_SOFT = {
  type: 'spring',
  stiffness: 300,
  damping: 28,
  mass: 0.9,
};

export const OVERLAY_VARIANTS = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.18, ease: EASE_OUT } },
  exit: { opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } },
};

export const MODAL_PANEL_VARIANTS = {
  hidden: { opacity: 0, y: 24, scale: 0.97 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: SPRING_SHEET,
  },
  exit: {
    opacity: 0,
    y: 16,
    scale: 0.975,
    transition: { duration: 0.15, ease: EASE_OUT },
  },
};

export const DIALOG_VARIANTS = {
  hidden: { opacity: 0, scale: 0.93, y: 8 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: SPRING_SNAPPY,
  },
  exit: {
    opacity: 0,
    scale: 0.95,
    y: 6,
    transition: { duration: 0.14, ease: EASE_OUT },
  },
};

export const PAGE_VARIANTS = {
  initial: { opacity: 0, y: 10 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.24, ease: EASE_OUT },
  },
  exit: {
    opacity: 0,
    y: -6,
    transition: { duration: 0.15, ease: EASE_OUT },
  },
};

export const TAB_PANEL_VARIANTS = {
  initial: { opacity: 0, y: 6 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.19, ease: EASE_OUT },
  },
  exit: {
    opacity: 0,
    y: -4,
    transition: { duration: 0.12, ease: EASE_OUT },
  },
};

export function ModalOverlay({ onBackdropClick, className = 'overlay', children }) {
  return (
    <motion.div
      className={className}
      variants={OVERLAY_VARIANTS}
      initial="hidden"
      animate="visible"
      exit="exit"
      onClick={e => {
        if (e.target === e.currentTarget) onBackdropClick?.();
      }}
    >
      {children}
    </motion.div>
  );
}

export function ModalPanel({
  className = 'modal',
  style,
  role,
  ariaLabel,
  testId,
  children,
}) {
  return (
    <motion.div
      className={className}
      style={style}
      role={role}
      aria-label={ariaLabel}
      data-testid={testId}
      variants={MODAL_PANEL_VARIANTS}
      initial="hidden"
      animate="visible"
      exit="exit"
    >
      {children}
    </motion.div>
  );
}

export function PageView({ children, className, style }) {
  return (
    <motion.div
      className={className}
      style={style}
      variants={PAGE_VARIANTS}
      initial="initial"
      animate="animate"
      exit="exit"
    >
      {children}
    </motion.div>
  );
}

export function TabPanel({ panelKey, children, className, style }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={panelKey}
        className={className}
        style={style}
        variants={TAB_PANEL_VARIANTS}
        initial="initial"
        animate="animate"
        exit="exit"
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

export function SlidingPill({ layoutId, className = '', style }) {
  return (
    <motion.span
      layoutId={layoutId}
      aria-hidden="true"
      className={className}
      style={style}
      transition={SPRING_SNAPPY}
    />
  );
}

export function StaggerContainer({ children, className, style, delay = 0, stagger = 0.035 }) {
  return (
    <motion.div
      className={className}
      style={style}
      initial="hidden"
      animate="visible"
      variants={{
        hidden: {},
        visible: {
          transition: {
            delayChildren: delay,
            staggerChildren: stagger,
          },
        },
      }}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({ children, className, style, y = 10 }) {
  return (
    <motion.div
      className={className}
      style={style}
      variants={{
        hidden: { opacity: 0, y },
        visible: {
          opacity: 1,
          y: 0,
          transition: { duration: 0.24, ease: EASE_OUT },
        },
      }}
    >
      {children}
    </motion.div>
  );
}

export function CheckPop({ checked, children, className = '' }) {
  return (
    <motion.span
      key={checked ? 'on' : 'off'}
      className={className}
      initial={checked ? { scale: 0.55, opacity: 0 } : { scale: 0.9, opacity: 0.7 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={SPRING_SNAPPY}
    >
      {children}
    </motion.span>
  );
}
