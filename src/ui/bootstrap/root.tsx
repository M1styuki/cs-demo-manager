import React, { StrictMode } from 'react';
import { Provider as ReduxProvider } from 'react-redux';
import { MotionConfig } from 'motion/react';
import { store } from 'csdm/ui/store/store';
import { AppLoader } from 'csdm/ui/bootstrap/app-loader';
import { LocaleProvider } from 'csdm/ui/bootstrap/locale-provider';
import { TitleBar } from 'csdm/ui/title-bar/title-bar';

import { SettingsProvider } from 'csdm/ui/bootstrap/settings-provider';
import { WebSocketProvider } from 'csdm/ui/bootstrap/web-socket-provider';
import { DatabaseLoader } from 'csdm/ui/bootstrap/database-loader';

import { ToastsProvider } from 'csdm/ui/components/toasts/toasts-provider';
import { APP_ELEMENT_ID } from 'csdm/ui/shared/element-ids';

function App() {
  return (
    <ReduxProvider store={store}>
      <MotionConfig reducedMotion="user">
        <LocaleProvider>
          <TitleBar />

          <div id={APP_ELEMENT_ID} className="h-[calc(100vh-var(--title-bar-height))]">
            <ToastsProvider>
              <SettingsProvider>
                <WebSocketProvider>
                  <DatabaseLoader>
                    <AppLoader />
                  </DatabaseLoader>
                </WebSocketProvider>
              </SettingsProvider>
            </ToastsProvider>
          </div>
        </LocaleProvider>
      </MotionConfig>
    </ReduxProvider>
  );
}

export function Root() {
  if (REACT_STRICT_MODE_ENABLED) {
    return (
      <StrictMode>
        <App />
      </StrictMode>
    );
  }

  return <App />;
}
