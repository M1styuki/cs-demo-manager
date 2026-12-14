import { app, Tray } from 'electron';
import path from 'node:path';
import { createTrayMenu } from './create-tray-menu';
import { windowManager } from './window-manager';
import { isMac } from 'csdm/node/os/is-mac';
import { isWindows } from 'csdm/node/os/is-windows';
import { getStaticFolderPath } from 'csdm/node/filesystem/get-static-folder-path';

export function createTray() {
  const iconName = isMac ? 'trayTemplate.png' : isWindows ? 'tray.ico' : 'tray.png';
  const trayIconPath = path.join(getStaticFolderPath(), 'images', 'tray', iconName);
  const tray = new Tray(trayIconPath);
  if (isWindows && app.isPackaged) {
    // Match the taskbar icon at the system's small-icon resolution. The
    // bundled tray asset remains available if the shell lookup fails.
    void app
      .getFileIcon(process.execPath, { size: 'small' })
      .then((icon) => {
        if (!icon.isEmpty() && !tray.isDestroyed()) tray.setImage(icon);
      })
      .catch((error: unknown) => logger.warn(error));
  }

  // ! 'double-click' event doesn't work on macOS when using setContextMenu()
  tray.on('double-click', async () => {
    const mainWindow = await windowManager.getOrCreateMainWindow();
    mainWindow.show();
  });

  const contextMenu = createTrayMenu();
  tray.setContextMenu(contextMenu);
  tray.setToolTip('集锦工作台 · CS2 POV');

  return tray;
}
