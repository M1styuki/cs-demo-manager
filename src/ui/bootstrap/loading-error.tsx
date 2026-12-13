import React, { type ReactNode } from 'react';
import { usePovLabel } from '../pov/use-pov-label';
export function LoadingError({ title, error }: { title: ReactNode; error: string }) {
  const l = usePovLabel();
  return (
    <div role="alert" className="pov-start">
      <strong>{l('startupError')}</strong>
      <button onClick={() => window.location.reload()}>{l('reload')}</button>
      <details>
        <summary>{l('details')}</summary>
        <p>{title}</p>
        <p className="select-text">{error}</p>
      </details>
    </div>
  );
}
