import React, { useEffect, useState } from 'react';
import { Control } from './control';
import { MaximizeIcon } from './maximize-icon';
import { UnMaximizeIcon } from './unmaximize-icon';

export function MaximizeControl() {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    void (async () => {
      const isWindowMaximized = await window.csdm.isWindowMaximized();
      setIsMaximized(isWindowMaximized);
    })();
  }, []);

  useEffect(() => {
    const onWindowUnMaximized = () => {
      setIsMaximized(false);
    };

    const onWindowMaximized = () => {
      setIsMaximized(true);
    };

    const unListenWindowUnMaximized = window.csdm.onWindowUnMaximized(onWindowUnMaximized);
    const unListenWindowMaximized = window.csdm.onWindowMaximized(onWindowMaximized);

    return () => {
      unListenWindowUnMaximized();
      unListenWindowMaximized();
    };
  }, []);

  const onUnMaximizeClick = () => {
    window.csdm.unMaximizeWindow();
  };
  const onMaximizeClick = () => {
    window.csdm.maximizeWindow();
  };

  return isMaximized ? (
    <Control action="restoreWindow" onClick={onUnMaximizeClick}>
      <UnMaximizeIcon />
    </Control>
  ) : (
    <Control action="maximizeWindow" onClick={onMaximizeClick}>
      <MaximizeIcon />
    </Control>
  );
}
