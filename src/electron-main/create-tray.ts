import { Tray } from 'electron';
import { POV_APP_NAME } from 'csdm/common/pov';
import { getWindowsIconPath } from './get-windows-icon-path';
import path from 'node:path';
import { createTrayMenu } from './create-tray-menu';
import { windowManager } from './window-manager';
import { isMac } from 'csdm/node/os/is-mac';
import { isWindows } from 'csdm/node/os/is-windows';
import { getStaticFolderPath } from 'csdm/node/filesystem/get-static-folder-path';

export function createTray() {
  const trayIconPath = isWindows
    ? getWindowsIconPath()
    : path.join(getStaticFolderPath(), 'images', 'tray', isMac ? 'trayTemplate.png' : 'tray.png');
  const tray = new Tray(trayIconPath);

  // ! 'double-click' event doesn't work on macOS when using setContextMenu()
  tray.on('double-click', async () => {
    const mainWindow = await windowManager.getOrCreateMainWindow();
    mainWindow.show();
  });

  const contextMenu = createTrayMenu();
  tray.setContextMenu(contextMenu);
  tray.setToolTip(POV_APP_NAME);

  return tray;
}
