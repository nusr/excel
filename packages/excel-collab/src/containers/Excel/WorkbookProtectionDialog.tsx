import { useEffect, useState } from 'react';
import type { IController } from '../../types';
import { ConfirmDialog } from '../../component/ConfirmDialog';
import { Checkbox } from '../../component/Checkbox';
import { TextField } from '../../component/TextField';
import i18n from '../../i18n';

type Props = {
  controller: IController;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
};

export function WorkbookProtectionDialog({ controller, isOpen, onOpenChange }: Props) {
  const [protectedNow, setProtectedNow] = useState(false);
  const [lockStructure, setLockStructure] = useState(true);
  const [lockWindows, setLockWindows] = useState(false);
  const [password, setPassword] = useState('');
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setProtectedNow(
      controller.isWorkbookStructureProtected() || controller.isWorkbookWindowsProtected(),
    );
    setLockStructure(true);
    setLockWindows(false);
    setPassword('');
    setVerifying(false);
  }, [controller, isOpen]);

  const confirm = () => {
    if (!protectedNow) {
      if (!lockStructure && !lockWindows) return false;
      const protectedWorkbook = controller.protectWorkbook(true, password, {
        lockStructure,
        lockWindows,
      });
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
      {!protectedNow && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--spacing-1)' }}>
          <Checkbox
            isSelected={lockStructure}
            onChange={setLockStructure}
            aria-label={i18n.t('protect-workbook-structure')}
          >
            {i18n.t('protect-workbook-structure')}
          </Checkbox>
          <Checkbox
            isSelected={lockWindows}
            onChange={setLockWindows}
            aria-label={i18n.t('protect-workbook-windows')}
          >
            {i18n.t('protect-workbook-windows')}
          </Checkbox>
        </div>
      )}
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
