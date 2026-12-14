import React, { useEffect } from 'react';
import { usePovLabel } from '../pov/use-pov-label';
import { WindowControls } from './window-controls/window-controls';

export function TitleBar() {
  const l = usePovLabel();
  const title = l('studio') + ' · ' + l('brand');
  useEffect(() => {
    document.title = title;
  }, [title]);
  const onDoubleClick = async () => {
    if (!window.csdm.isMac) {
      return;
    }

    const isWindowMaximized = await window.csdm.isWindowMaximized();
    if (isWindowMaximized) {
      window.csdm.unMaximizeWindow();
    } else {
      window.csdm.maximizeWindow();
    }
  };

  return (
    <div onDoubleClick={onDoubleClick} className="pov-bar drag">
      <div className="pov-logo" aria-hidden="true">
        <svg width="26" height="26" viewBox="0 0 28 28">
          <rect x="1" y="1" width="26" height="26" rx="8" fill="currentColor" />
          <path d="M8 7h2v14H8zM13 7l10 7-10 7z" fill="#171628" />
        </svg>
      </div>
      <strong>{l('studio')}</strong>
      <span>{l('brand')}</span>
      {!window.csdm.isMac && <WindowControls />}
    </div>
  );
}
