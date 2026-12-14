import React, { useEffect } from 'react';
import { usePovLabel } from 'csdm/ui/pov/use-pov-label';
import { POV_TOOLS_ID } from 'csdm/ui/shared/element-ids';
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
        <svg width="29" height="29" viewBox="0 0 32 32" fill="none">
          <defs>
            <linearGradient id="studio-mark" x1="0" y1="0" x2="1" y2="1">
              <stop stopColor="#e4dfff" />
              <stop offset="0.52" stopColor="#b8aaff" />
              <stop offset="1" stopColor="#8272f8" />
            </linearGradient>
          </defs>
          <path
            fill="url(#studio-mark)"
            d="M13.4 4.4a1.9 1.9 0 0 1 2.8-1.2L30 14.4a2 2 0 0 1-.2 3.3L10.7 28.9c-1.5.9-3.1-.3-2.7-2L13.4 4.4Z"
          />
          <path fill="#8c7aff" d="M5.4 6.5a2.7 2.7 0 0 1 2.5-2H10L4.6 27H2.8a2 2 0 0 1-2-2.5Z" />
          <path fill="#28233c" d="m17 11.3 5.6 4.5-7.5 4.4Z" />
        </svg>
      </div>
      <strong>{l('studio')}</strong>
      <span>{l('brand')}</span>
      <div id={POV_TOOLS_ID} className="pov-shell" data-tools-slot="" />
      {!window.csdm.isMac && <WindowControls />}
    </div>
  );
}
