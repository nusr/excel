import { useEffect, useState } from 'react';
import type { IController } from '../../types';
import { ConfirmDialog } from '../../component/ConfirmDialog';
import { TextField } from '../../component/TextField';
import i18n from '../../i18n';

type Props = {
  controller: IController;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
};

export function WorkbookProtectionDialog({ controller, isOpen, onOpenChange }: Props) {
  const [protectedNow, setProtectedNow] = useState(false);
  const [password, setPassword] = useState('');
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setProtectedNow(controller.isWorkbookStructureProtected());
    setPassword('');
    setVerifying(false);
  }, [controller, isOpen]);

  const confirm = () => {
    if (!protectedNow) {
      const protectedWorkbook = controller.protectWorkbook(true, password);
      if (protectedWorkbook) setPassword('');
      return protectedWorkbook;
    }
    if (verifying) return false;
    setVerifying(true);
    void controller.unprotectWorkbook(password).then((ok) => {
      setVerifying(false);
      if (!ok) return;
      setPassword('');
      onOpenChange(false);
    });
    return false;
  };

  return (
    <ConfirmDialog
      title={i18n.t(protectedNow ? 'unprotect-workbook' : 'protect-workbook')}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      onOk={confirm}
      onCancel={() => setPassword('')}
    >
      <TextField
        label={i18n.t('password')}
        description={!protectedNow ? i18n.t('protect-workbook-hint') : undefined}
        value={password}
        onChange={setPassword}
        isDisabled={verifying}
        autoFocus
        inputProps={{ 'data-testid': 'workbook-protect-password', type: 'password' }}
      />
    </ConfirmDialog>
  );
}
