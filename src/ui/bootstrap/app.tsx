import React from 'react';
import { Library } from '../pov/library';
import { AppWrapper } from './app-wrapper';
import { AppContent } from './app-content';

export function App() {
  return (
    <AppWrapper>
      <AppContent>
        <Library />
      </AppContent>
    </AppWrapper>
  );
}
