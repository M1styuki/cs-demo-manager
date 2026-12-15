import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { POV_APP_NAME } from 'csdm/common/pov';
import { POV_TOOLS_ID } from 'csdm/ui/shared/element-ids';
import { WindowControls } from './window-controls/window-controls';

// Keep the window controls available during startup and errors. When a view is
// ready, its own toolbar shares the same row and the empty space stays draggable.
export function TitleBar() {
  const onDoubleClick = async (event: React.MouseEvent) => {
    if (!window.csdm.isMac || (event.target instanceof Element && event.target.closest('button,label,input,select'))) {
      return;
    }
    if (await window.csdm.isWindowMaximized()) {
      window.csdm.unMaximizeWindow();
    } else {
      window.csdm.maximizeWindow();
    }
  };

  return (
    <div onDoubleClick={onDoubleClick} className="pov-bar drag">
      <div id={POV_TOOLS_ID} className="pov-shell" data-tools-slot="" />
      {!window.csdm.isMac && <WindowControls />}
    </div>
  );
}

export function WindowToolbar({ title, children }: { title: string; children: React.ReactNode }) {
  const slot = document.getElementById(POV_TOOLS_ID);
  useEffect(() => {
    document.title = title + ' · ' + POV_APP_NAME;
    return () => {
      document.title = POV_APP_NAME;
    };
  }, [title]);
  return slot ? createPortal(children, slot) : children;
}
