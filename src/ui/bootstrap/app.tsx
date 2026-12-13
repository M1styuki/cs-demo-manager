import React from 'react';
import { Outlet } from 'react-router';
import { AppWrapper } from './app-wrapper';
import { AppContent } from './app-content';
import { ContextMenuProvider } from '../components/context-menu/context-menu-provider';

export function App() {
  return (
    <ContextMenuProvider>
      <AppWrapper>
        <AppContent>
          <Outlet />
        </AppContent>
      </AppWrapper>
    </ContextMenuProvider>
  );
}
