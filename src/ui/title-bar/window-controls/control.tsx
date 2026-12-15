import React from 'react';
import type { ReactNode } from 'react';
import clsx from 'clsx';
import { usePovLabel } from 'csdm/ui/pov/use-pov-label';

type Props = {
  children: ReactNode;
  onClick: () => void;
  action: 'minimizeWindow' | 'maximizeWindow' | 'restoreWindow' | 'close';
};

export function Control({ children, onClick, action }: Props) {
  const l = usePovLabel();
  const label = l(action);
  return (
    <button
      type="button"
      aria-label={label}
      data-tip={label}
      className={clsx(
        'flex h-full w-48 items-center justify-center',
        action === 'close' ? 'hover:bg-[#c42b1c]' : 'hover:bg-gray-300',
      )}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
