// This boundary is outside the locale and app providers.
/* oxlint-disable lingui/no-unlocalized-strings */
import React from 'react';
import { useRouteError } from 'react-router';
export function ErrorBoundary() {
  const error = useRouteError();
  return (
    <div className="pov-start" role="alert">
      <strong>工作台加载失败</strong>
      <button onClick={() => window.location.reload()}>重新加载</button>
      <details>
        <summary>技术详情</summary>
        <p className="select-text">{error instanceof Error ? error.message : String(error)}</p>
      </details>
    </div>
  );
}
