import React, { FunctionComponent, memo } from 'react';
import i18n from '../i18n';
import { Modal } from './Modal';
import { Dialog as AriaDialog, Heading } from './Dialog';
import { Button } from './Button';

export interface ConfirmDialogProps {
  title: string;
  isOpen?: boolean;
  children: React.ReactNode;
  onOk?: () => boolean | undefined;
  onOpenChange?: (isOpen: boolean) => void;
  onCancel?: () => void;
  isDismissable?: boolean;
  isOkDisabled?: boolean;
}

/** A modal dialog with a title and Cancel / Confirm buttons. */
export const ConfirmDialog: FunctionComponent<ConfirmDialogProps> = memo((props) => {
  const {
    children,
    title,
    onOk,
    onCancel,
    isDismissable = true,
    isOkDisabled,
    isOpen,
    onOpenChange,
  } = props;
  return (
    <Modal isDismissable={isDismissable} isOpen={isOpen} onOpenChange={onOpenChange}>
      <AriaDialog>
        <Heading slot="title">{title}</Heading>
        <div style={{ padding: 'var(--spacing-2) 0' }}>{children}</div>
        <div
          style={{
            display: 'flex',
            gap: 'var(--spacing-2)',
            justifyContent: 'flex-end',
          }}
        >
          <Button
            slot="close"
            variant="secondary"
            onPress={() => {
              onCancel?.();
            }}
            data-testid="dialog-cancel-button"
            aria-label="Cancel"
          >
            {i18n.t('cancel')}
          </Button>
          <Button
            isDisabled={isOkDisabled}
            onPress={() => {
              if (onOk && !onOk()) {
                return;
              }
              onOpenChange?.(false);
            }}
            data-testid="dialog-confirm-button"
            aria-label="Confirm"
          >
            {i18n.t('confirm')}
          </Button>
        </div>
      </AriaDialog>
    </Modal>
  );
});
