import path from 'node:path';
import { app } from 'electron';
import { getStaticFolderPath } from 'csdm/node/filesystem/get-static-folder-path';

// The packaged icon sits outside app.asar so Windows can load its native
// small-image variants directly. Development reads the same source asset.
export function getWindowsIconPath() {
  return app.isPackaged
    ? path.join(getStaticFolderPath(), 'images', 'tray', 'tray.ico')
    : path.join(getStaticFolderPath(), '..', 'build-assets', 'pov-studio.ico');
}
