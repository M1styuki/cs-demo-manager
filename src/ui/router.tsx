import React from 'react';
import { createHashRouter, createRoutesFromElements, Route } from 'react-router';
import { Root } from 'csdm/ui/bootstrap/root';
import { ErrorBoundary } from './error-boundary';

export const router = createHashRouter(
  createRoutesFromElements(<Route path="*" element={<Root />} errorElement={<ErrorBoundary />} />),
);
