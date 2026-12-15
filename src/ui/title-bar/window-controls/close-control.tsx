import React from 'react';
import { CloseIcon } from './close-icon';
import { Control } from './control';

export function CloseControl() {
  const onClick = () => {
    window.csdm.closeWindow();
  };

  return (
    <Control action="close" onClick={onClick}>
      <CloseIcon />
    </Control>
  );
}
