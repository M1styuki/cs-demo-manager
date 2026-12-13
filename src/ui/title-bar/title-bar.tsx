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
        <svg width="26" height="24" viewBox="0 0 26 24">
          <path d="M3 4h5v16H3zM11 4l13 8-13 8z" />
        </svg>
      </div>
      <strong>{l('studio')}</strong>
      <span>{l('brand')}</span>
      {!window.csdm.isMac && <WindowControls />}
    </div>
  );
}
