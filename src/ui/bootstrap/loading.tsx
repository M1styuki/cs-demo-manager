import React from 'react';
import { Spinner } from '../components/spinner';
import { usePovLabel } from 'csdm/ui/pov/use-pov-label';
export function Loading() {
  const l = usePovLabel();
  return (
    <div className="pov-start" role="status">
      <Spinner size={28} />
      <p>{l('opening')}</p>
    </div>
  );
}
