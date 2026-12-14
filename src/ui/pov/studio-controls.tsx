import React, { useEffect, useRef } from 'react';
import { usePovLabel } from './use-pov-label';

const glyphs = {
  edit: <path d="m5 14 10-10c2-2 7 3 5 5L10 19l-7 2Zm8-8 5 5" />,
  trash: <path d="M3 6h18M9 6V3h6v3M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7m4-7v7" />,
  zoomIn: <path d="M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5M7.5 10.5h6m-3-3v6" />,
  zoomOut: <path d="M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5M7.5 10.5h6" />,
  fit: <path d="M3 4v16M21 4v16M6 12h12M9 9l-3 3 3 3m6-6 3 3-3 3" />,
  fitCut: <path d="M6 5H3v14h3M18 5h3v14h-3M9 9h6v6H9z" />,
  undo: <path d="M4 5v5h5M4 10a8 8 0 1 1 1.5 7" />,
  person: <path d="M16 7.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 20c0-8 16-8 16 0" />,
  grid: <path d="M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z" />,
  list: <path d="M4 5h.5m4 0H20M4 12h.5m4 0H20M4 19h.5m4 0H20" />,
  map: <path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3ZM9 3v15M15 6v15" />,
  sort: <path d="M4 6h10M4 12h7M4 18h4M18 5v14l-3-3m3 3 3-3" />,
  defense: <path d="m12 3 8 3v5q0 6-8 10-8-4-8-10V6Z M9 12l2 2 4-4" />,
  attack: <path d="M12 3 3 10l3 10 6-5 6 5 3-10ZM7 11l5-4 5 4" />,
  stack: <path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5" />,
  key: <path d="M10 5h11m-11 7h11m-11 7h11M3 3h3v4H3zm0 7h3v4H3zm0 7h3v4H3z" />,
  burst: <path d="M12 2v5m0 10v5M2 12h5m10 0h5M5 5l3 3m8 8 3 3m-14 0 3-3m8-8 3-3M11 12a1 1 0 1 1 2 0 1 1 0 1 1-2 0Z" />,
  start: <path d="M10 4H5v16h5M18 6v12M14 10l-3 2 3 2" />,
  end: <path d="M14 4h5v16h-5M6 6v12M10 10l3 2-3 2" />,
  names: <path d="M3 5h18v14H3zM14 10h4m-4 4h3M6 16c0-3 6-3 6 0M11 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z" />,
  down: <path d="m6 9 6 6 6-6" />,
  clock: <path d="M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2" />,
  keyboard: (
    <path d="M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8" />
  ),
  speed: <path d="M4 18a10 10 0 1 1 16 0M12 13l5-5M13.5 14a1.5 1.5 0 1 0-3 0 1.5 1.5 0 1 0 3 0Z" />,
  focus: <path d="M9 3H4v5m11-5h5v5M4 16v5h5m11-5v5h-5M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z" />,
  clip: (
    <path d="m9 15 11-11M9 9l11 11M10 12l-3 3m1-8a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM8 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z" />
  ),
  stop: <path d="M6 6h12v12H6z" />,

  folder: <path d="M3 6a2 2 0 0 1 2-2h5l2.5 3H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18" />,
  refresh: <path d="M20 5v6h-6M4 19v-6h6M20 11a8.2 8.2 0 0 0-15-4M4 13a8.2 8.2 0 0 0 15 4" />,
  search: <path d="M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM16 16l5 5" />,
  add: <path d="M5 12h14M12 5v14" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  queue: <path d="M4 5h16M4 12h9M4 19h9M17 11v9l5-4.5Z" />,
  play: <path d="M6.5 4.5v15L19 12Z" />,
  pause: <path d="M5.5 4.5h3.8v15H5.5ZM14.7 4.5h3.8v15h-3.8Z" />,
  preview: <path d="M3 7V4h4M17 4h4v3M3 17v3h4M17 20h4v-3M10 8v8l6-4Z" />,
  previous: <path d="M5 5v14M19 5v14L9 12Z" />,
  next: <path d="M19 5v14M5 5v14l10-7Z" />,
  left: <path d="m15 5-7 7 7 7" />,
  right: <path d="m9 5 7 7-7 7" />,
  expand: <path d="M4 10V4h6M14 4h6v6M4 14v6h6M14 20h6v-6" />,
  shrink: <path d="M10 4v6H4M20 10h-6V4M10 20v-6H4M14 20v-6h6" />,
  event: <path d="M4 5h16M4 19h16M4 12h4l3-4 3 8 3-4h3" />,
  check: <path d="m4 12 5 5L20 6" />,
  film: <path d="M3 4h18v16H3ZM7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" />,
};

export function StudioIcon({ name, size = 18 }: { name: keyof typeof glyphs; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={name === 'play' || name === 'pause' ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {glyphs[name]}
    </svg>
  );
}

type DialogProps = {
  title: string;
  icon?: keyof typeof glyphs;
  close: () => void;
  children: React.ReactNode;
  drawer?: boolean;
};

export function StudioDialog({ title, icon, close, children, drawer = false }: DialogProps) {
  const l = usePovLabel();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      data-drawer={drawer}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div>
        <header>
          <h2 className="flex items-center gap-12">
            {icon && <StudioIcon name={icon} size={20} />}
            {title}
          </h2>
          <button type="button" aria-label={l('close')} title={l('close')} onClick={close}>
            <StudioIcon name="close" size={21} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

// One top-layer hint works inside scrollable panels, the title bar and modal
// dialogs without making individual playback controls manage hover timers.
export function StudioHints() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const hint = ref.current!;
    const controller = new AbortController();
    const options = { signal: controller.signal, capture: true };
    let owner: HTMLElement | undefined;
    let timer = 0;
    const close = () => {
      owner = undefined;
      window.clearTimeout(timer);
      if (hint.matches(':popover-open')) hint.hidePopover();
    };
    const enter = (e: Event) => {
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-tip]') : null;
      if (!el || el === owner || (e.type === 'focusin' && !el.matches(':focus-visible'))) return;
      close();
      owner = el;
      timer = window.setTimeout(
        () => {
          if (!el.isConnected || !el.getClientRects().length) return;
          const text = el.dataset.tip || (el.scrollWidth > el.clientWidth + 1 ? el.textContent : '');
          if (!text) return;
          const rect = el.getBoundingClientRect();
          hint.querySelector('span')!.textContent = text;
          hint.querySelector('kbd')!.textContent = el.dataset.key ?? '';
          hint.showPopover();
          const x = rect.left + (rect.width - hint.offsetWidth) / 2;
          hint.style.left = Math.min(window.innerWidth - 8 - hint.offsetWidth, Math.max(8, x)) + 'px';
          const above = rect.top - 8 - hint.offsetHeight;
          hint.style.top = (above >= 8 ? above : rect.bottom + 8) + 'px';
        },
        e.type === 'focusin' ? 140 : 340,
      );
    };
    const leave = (e: PointerEvent | FocusEvent) => {
      if (
        owner &&
        e.target instanceof Node &&
        owner.contains(e.target) &&
        !(e.relatedTarget instanceof Node && owner.contains(e.relatedTarget))
      )
        close();
    };
    document.addEventListener('pointerover', enter, options);
    document.addEventListener('pointerout', leave, options);
    document.addEventListener('focusin', enter, options);
    document.addEventListener('focusout', leave, options);
    for (const type of ['pointerdown', 'keydown', 'scroll', 'resize', 'blur'])
      window.addEventListener(type, close, options);
    return () => {
      controller.abort();
      close();
    };
  }, []);
  return (
    <div ref={ref} popover="manual" aria-hidden="true" data-studio-hint="">
      <span />
      <kbd />
    </div>
  );
}
