import React from 'react';
import { Trans } from '@lingui/react/macro';
import { WindowControls } from './window-controls/window-controls';

export function TitleBar() {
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
    <div
      onDoubleClick={onDoubleClick}
      className="relative z-10 flex h-(--title-bar-height) items-center overflow-hidden border-b border-b-gray-300 bg-gray-50 text-gray-900 drag"
    >
      <div className="mx-auto flex items-center gap-x-16">
        <p>
          <Trans>CS Demo Manager · POV {APP_VERSION}</Trans>
        </p>
      </div>
      {!window.csdm.isMac && <WindowControls />}
    </div>
  );
}
