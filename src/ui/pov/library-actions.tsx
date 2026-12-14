import React, { useEffect, useRef, useState } from 'react';
import type { LibraryPreview, LibraryRequest, LibraryResult } from 'csdm/common/pov';
import { RendererClientMessageName as Message } from 'csdm/server/messages/renderer-client-message-name';
import { useWebSocketClient } from 'csdm/ui/hooks/use-web-socket-client';
import { StudioDialog, StudioIcon } from './studio-controls';
import { usePovLabel } from './use-pov-label';

type Props = {
  request: LibraryRequest;
  dismiss: () => void;
  complete: (result: LibraryResult) => void;
};

export function LibraryConfirmation({ request, dismiss, complete }: Props) {
  const l = usePovLabel();
  const client = useWebSocketClient();
  const [working, setWorking] = useState(false);
  const [preview, setPreview] = useState<LibraryPreview>();
  const [failed, setFailed] = useState(false);
  const submitting = useRef(false);
  const deleting = request.op === 'delete';
  const all = request.op === 'clear-all';
  useEffect(() => {
    let active = true;
    void client
      .send({ name: Message.PreviewPovLibrary, payload: request })
      .then((result) => {
        if (!active) return;
        if ('error' in result) setFailed(true);
        else setPreview(result.value);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [request, client]);

  const confirm = async () => {
    if (!preview || failed || submitting.current) return;
    submitting.current = true;
    setWorking(true);
    try {
      const result = await client.send({ name: Message.ManagePovLibrary, payload: preview.ticket });
      if ('error' in result) setFailed(true);
      else complete(result.value);
    } catch {
      setFailed(true);
    } finally {
      setWorking(false);
      submitting.current = false;
    }
  };
  return (
    <StudioDialog
      title={l(deleting ? 'eraseTitle' : all ? 'wipeAllTitle' : 'wipeTitle')}
      icon={deleting ? 'trash' : 'clear'}
      close={dismiss}
      pending={working}
    >
      <div data-maintenance="" data-danger={deleting} aria-busy={working}>
        <div data-target="">
          <StudioIcon name={all ? 'stack' : 'film'} size={20} />
          {all ? (
            <b>
              {l('matchInfo')} · {preview?.demos ?? request.demos.length}
            </b>
          ) : (
            <div className="min-w-0">
              <b>{request.demo.filePath.split(/[\\/]/).at(-1)}</b>
              <span>{request.demo.filePath}</span>
            </div>
          )}
        </div>
        <p>{l(all ? 'allScope' : 'wipeScope')}</p>
        {preview && preview.sidecars > 0 && (
          <div data-companions="">
            <b>
              {l('sidecarCount')} · {preview.sidecars}
            </b>
            <p>{l('includesFiles')}</p>
          </div>
        )}
        <div>
          <p data-impact="">{l(deleting ? 'eraseScope' : 'resetScope')}</p>
          <p>{l('keepTakes')}</p>
        </div>
        {failed && <p role="alert">{l('maintenanceFailed')}</p>}
        <footer className="flex items-center justify-end gap-12">
          <button className="pov-button" disabled={working} onClick={dismiss}>
            {l('cancel')}
          </button>
          <button data-confirm="" className="pov-primary" disabled={failed || !preview || working} onClick={confirm}>
            <StudioIcon name={deleting ? 'trash' : 'clear'} size={16} />
            {l(working ? 'removing' : !preview && !failed ? 'verifying' : deleting ? 'erase' : 'wipe')}
          </button>
        </footer>
      </div>
    </StudioDialog>
  );
}
