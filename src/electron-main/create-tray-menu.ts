import { app, Menu } from 'electron';
import { i18n } from '@lingui/core';
import { windowManager } from './window-manager';

export function createTrayMenu() {
  return Menu.buildFromTemplate([
    {
      label: i18n.t({ id: 'trayMenu.openApp', message: '打开集锦工作台' }),
      click: async () => {
        const mainWindow = await windowManager.getOrCreateMainWindow();
        mainWindow.show();
      },
    },
    { type: 'separator' },
    { label: i18n.t({ id: 'trayMenu.quit', message: '退出' }), click: () => app.quit() },
  ]);
}
