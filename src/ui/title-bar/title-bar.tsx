import React, { useEffect } from 'react';
import { POV_APP_NAME } from 'csdm/common/pov';
import { WindowControls } from './window-controls/window-controls';

// Keep system buttons available even if the library is still loading.
// The active view provides drag regions within its own controls.
export function TitleBar() {
  useEffect(() => {
    if (!window.csdm.isMac) return;
    const onDoubleClick = async (event: MouseEvent) => {
      const target = event.target;
      if (
        !(target instanceof Element) ||
        !target.closest('.drag') ||
        target.closest('button,label,input,select,.no-drag')
      ) {
        return;
      }
      if (await window.csdm.isWindowMaximized()) {
        window.csdm.unMaximizeWindow();
      } else {
        window.csdm.maximizeWindow();
      }
    };
    window.addEventListener('dblclick', onDoubleClick);
    return () => window.removeEventListener('dblclick', onDoubleClick);
  }, []);
  return <div className="pov-bar drag">{!window.csdm.isMac && <WindowControls />}</div>;
}

export function useWindowTitle(title: string) {
  useEffect(() => {
    document.title = title ? title + ' · ' + POV_APP_NAME : POV_APP_NAME;
    return () => {
      document.title = POV_APP_NAME;
    };
  }, [title]);
}
