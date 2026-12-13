import React from 'react';
import { useBootstrapState } from '../use-bootstrap-state';
import { usePovLabel } from 'csdm/ui/pov/use-pov-label';
export function ConnectDatabase() {
  const { error } = useBootstrapState();
  const l = usePovLabel();
  return (
    <div className="pov-start" role="alert">
      <strong>{l('database')}</strong>
      <p>{l('databaseHint')}</p>
      {error && (
        <details>
          <summary>{l('details')}</summary>
          <p className="select-text">{error.message}</p>
        </details>
      )}
      <button onClick={() => window.location.reload()}>{l('reload')}</button>
    </div>
  );
}
