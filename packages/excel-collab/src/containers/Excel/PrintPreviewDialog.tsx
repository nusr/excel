import { useEffect, useRef, useState } from 'react';
import type { IController } from '../../types';
import { Button } from '../../component/Button';
import { Dialog, Heading } from '../../component/Dialog';
import { Modal } from '../../component/Modal';
import i18n from '../../i18n';
import { convertToPDFData } from './exportPdf';
import './PrintPreviewDialog.css';

type Props = {
  controller: IController;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
};

export function PrintPreviewDialog({ controller, isOpen, onOpenChange }: Props) {
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    let objectUrl: string | undefined;
    setUrl(undefined);
    setError(undefined);
    void convertToPDFData(controller)
      .then((data) => {
        const buffer = new ArrayBuffer(data.byteLength);
        new Uint8Array(buffer).set(data);
        objectUrl = URL.createObjectURL(new Blob([buffer], { type: 'application/pdf' }));
        if (active) setUrl(objectUrl);
        else URL.revokeObjectURL(objectUrl);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [controller, isOpen]);

  const print = () => {
    const printWindow = frame.current?.contentWindow;
    if (!printWindow) {
      setError(i18n.t('page-preview-unavailable'));
      return;
    }
    try {
      printWindow.focus();
      printWindow.print();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <Modal isOpen={isOpen} onOpenChange={onOpenChange}>
      <Dialog>
        <Heading slot="title">{i18n.t('page-print-preview')}</Heading>
        <div className="excel-print-preview">
          {error ? (
            <div role="alert">{error}</div>
          ) : url ? (
            <iframe
              ref={frame}
              title={i18n.t('page-print-preview')}
              src={url}
              data-testid="print-preview-frame"
            />
          ) : (
            <div role="status">{i18n.t('page-preview-loading')}</div>
          )}
        </div>
        <div style={{ display: 'flex', justifyContent: 'end', gap: 8, marginTop: 12 }}>
          <Button
            variant="secondary"
            aria-label={i18n.t('cancel')}
            onPress={() => onOpenChange(false)}
          >
            {i18n.t('cancel')}
          </Button>
          <Button aria-label={i18n.t('page-print')} onPress={print} isDisabled={!url}>
            {i18n.t('page-print')}
          </Button>
        </div>
      </Dialog>
    </Modal>
  );
}
