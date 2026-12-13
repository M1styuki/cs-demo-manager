import React, { useEffect, useState } from 'react';
import { ServerPushMessageName, type ServerPushMessagePayload } from 'csdm/server/messages/server-push-message-name';
import { useWebSocketClient } from 'csdm/ui/hooks/use-web-socket-client';
import { usePovLabel } from './use-pov-label';

type Progress = ServerPushMessagePayload[typeof ServerPushMessageName.PovProgress];

export function PovProgress({ recording = false }: { recording?: boolean }) {
  const client = useWebSocketClient();
  const l = usePovLabel();
  const [{ stage, progress }, setInfo] = useState<Progress>({ stage: recording ? 'record' : 'hash' });
  useEffect(() => {
    const update = (info: Progress) => setInfo(info);
    client.on(ServerPushMessageName.PovProgress, update);
    return () => {
      client.off(ServerPushMessageName.PovProgress, update);
    };
  }, [client]);
  const title = l(
    stage === 'record' ? 'recording' : stage === 'check' ? 'checking' : stage === 'analyze' ? 'phase' : stage,
  );
  return (
    <div className="flex w-full items-center justify-center gap-12 py-8">
      <span>{title}</span>
      <progress className="w-1/2" aria-label={title} max={100} value={progress} />
      {progress !== undefined && <span className="tabular-nums">{Math.floor(progress)}%</span>}
    </div>
  );
}
