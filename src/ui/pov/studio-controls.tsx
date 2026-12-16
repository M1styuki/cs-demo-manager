import React, { useEffect, useRef } from 'react';
import { usePovLabel } from './use-pov-label';

import {
  Activity,
  ArrowDownWideNarrow,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Crosshair,
  Film,
  FolderOpen,
  Gauge,
  IdCard,
  Keyboard,
  Layers3,
  LayoutGrid,
  List,
  ListTree,
  ListVideo,
  LocateFixed,
  Map as MapIcon,
  Maximize,
  Minimize,
  MoveHorizontal,
  PanelLeftOpen,
  PanelRightOpen,
  Pause,
  PencilLine,
  Play,
  Plus,
  RefreshCw,
  Scan,
  Scissors,
  Search,
  SkipBack,
  SkipForward,
  Square,
  SquarePlay,
  Trash2,
  Undo2,
  UserRound,
  UsersRound,
  Ellipsis,
  Eraser,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { gameIcon } from './game-icons';

const glyphs = {
  edit: PencilLine,
  trash: Trash2,
  zoomIn: ZoomIn,
  zoomOut: ZoomOut,
  fit: MoveHorizontal,
  fitCut: Scan,
  undo: Undo2,
  person: UserRound,
  people: UsersRound,
  more: Ellipsis,
  clear: Eraser,
  grid: LayoutGrid,
  list: List,
  map: MapIcon,
  sort: ArrowDownWideNarrow,
  stack: Layers3,
  key: ListTree,
  burst: Crosshair,
  start: PanelLeftOpen,
  end: PanelRightOpen,
  names: IdCard,
  down: ChevronDown,
  clock: Clock3,
  keyboard: Keyboard,
  speed: Gauge,
  focus: LocateFixed,
  clip: Scissors,
  stop: Square,
  folder: FolderOpen,
  refresh: RefreshCw,
  search: Search,
  add: Plus,
  close: X,
  queue: ListVideo,
  play: Play,
  pause: Pause,
  preview: SquarePlay,
  previous: SkipBack,
  next: SkipForward,
  left: ChevronLeft,
  right: ChevronRight,
  expand: Maximize,
  shrink: Minimize,
  event: Activity,
  check: Check,
  film: Film,
};
type IconName = keyof typeof glyphs | 'defense' | 'attack';

export function StudioIcon({ name, size = 18 }: { name: IconName; size?: number }) {
  if (name === 'defense' || name === 'attack') {
    const src = gameIcon(name === 'defense' ? 'counter-terrorist' : 'terrorist');
    return (
      <span data-emblem="" aria-hidden="true" style={{ fontSize: size, maskImage: 'url("' + src + '#emblem")' }} />
    );
  }
  const Icon = glyphs[name];
  const filled = name === 'play' || name === 'pause';
  return (
    <Icon aria-hidden="true" size={size} strokeWidth={filled ? 1.4 : 1.8} fill={filled ? 'currentColor' : 'none'} />
  );
}

// Recorder actions live next to the content they affect, across the roster and map.
export const ReplayTools = React.createContext<{
  home?: React.ReactNode;
  player?: React.ReactNode;
  demo?: React.ReactNode;
  shortcuts?: React.ReactNode;
}>({});

type DialogProps = {
  title: string;
  icon?: IconName;
  close: () => void;
  children: React.ReactNode;
  pending?: boolean;
};

export function StudioDialog({ title, icon, close, children, pending = false }: DialogProps) {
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
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!pending) close();
      }}
      onClick={(e) => {
        if (!pending && e.target === e.currentTarget) close();
      }}
    >
      <div>
        <header>
          <h2 className="flex items-center gap-12">
            {icon && <StudioIcon name={icon} size={20} />}
            {title}
          </h2>
          <button type="button" disabled={pending} aria-label={l('close')} data-tip={l('close')} onClick={close}>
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
    let owner: HTMLElement | SVGElement | undefined;
    let timer = 0;
    const close = () => {
      owner = undefined;
      window.clearTimeout(timer);
      if (hint.matches(':popover-open')) hint.hidePopover();
    };
    const enter = (e: Event) => {
      const el = e.target instanceof Element ? e.target.closest<HTMLElement | SVGElement>('[data-tip]') : null;
      if (!el || el === owner || (e.type === 'focusin' && !el.matches(':focus-visible'))) return;
      close();
      owner = el;
      timer = window.setTimeout(
        () => {
          if (!el.isConnected || !el.getClientRects().length || document.querySelector('select:open')) return;
          const text = el.dataset.tip || (el.scrollWidth > el.clientWidth + 1 ? el.textContent : '');
          if (!text) return;
          const rect = el.getBoundingClientRect();
          hint.querySelector('span')!.textContent = text;
          hint.querySelector('kbd')!.textContent = el.dataset.key ?? '';
          hint.showPopover();
          const x = rect.left + (rect.width - hint.offsetWidth) / 2;
          const above = rect.top - 8 - hint.offsetHeight;
          const below = rect.bottom + 8;
          const fitsBelow = below + hint.offsetHeight <= window.innerHeight - 8;
          const y = above < 8 || (el.hasAttribute('data-open-demo') && fitsBelow) ? below : above;
          hint.style.left = Math.max(8, Math.min(x, window.innerWidth - 8 - hint.offsetWidth)) + 'px';
          hint.style.top = Math.max(8, Math.min(y, window.innerHeight - 8 - hint.offsetHeight)) + 'px';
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
