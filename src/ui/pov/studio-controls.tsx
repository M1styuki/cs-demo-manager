import React, { useEffect, useRef } from 'react';
import { usePovLabel } from './use-pov-label';

const glyphs = {
  folder: <path d="M3 6a2 2 0 0 1 2-2h5l2.5 3H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18" />,
  refresh: <path d="M20 5v6h-6M4 19v-6h6M20 11a8.2 8.2 0 0 0-15-4M4 13a8.2 8.2 0 0 0 15 4" />,
  search: <path d="M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM16 16l5 5" />,
  add: <path d="M5 12h14M12 5v14" />,
  minus: <path d="M5 12h14" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  queue: <path d="M4 5h16M4 12h9M4 19h9M17 11v9l5-4.5Z" />,
  play: <path d="M6.5 4.5v15L19 12Z" />,
  pause: <path d="M5.5 4.5h3.8v15H5.5ZM14.7 4.5h3.8v15h-3.8Z" />,
  preview: <path d="M3 7V4h4M17 4h4v3M3 17v3h4M17 20h4v-3M10 8v8l6-4Z" />,
  previous: <path d="M5 5v14M19 5v14L9 12Z" />,
  next: <path d="M19 5v14M5 5v14l10-7Z" />,
  left: <path d="m15 5-7 7 7 7" />,
  right: <path d="m9 5 7 7-7 7" />,
  arrow: <path d="M4 12h16m-6-6 6 6-6 6" />,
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
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {glyphs[name]}
    </svg>
  );
}

type DialogProps = { title: string; close: () => void; children: React.ReactNode; drawer?: boolean };

export function StudioDialog({ title, close, children, drawer = false }: DialogProps) {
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
          <h2>{title}</h2>
          <button type="button" aria-label={l('close')} title={l('close')} onClick={close}>
            <StudioIcon name="close" size={21} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
