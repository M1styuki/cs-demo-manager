import React from 'react';
import { createHashRouter, createRoutesFromElements, Route } from 'react-router';
import { Root } from 'csdm/ui/bootstrap/root';
import { ErrorBoundary } from './error-boundary';
import { Library } from './pov/library';

export const router = createHashRouter(
  createRoutesFromElements(
    <Route path="/" element={<Root />} errorElement={<ErrorBoundary />}>
      <Route path="*" element={<Library />} />
    </Route>,
  ),
);
