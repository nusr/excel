import React, { memo, Fragment, useContext, useMemo, useState } from 'react';
import { ConfirmDialog } from '../../component/ConfirmDialog';
import { useExcel, useEditorStores } from '../store';
import i18n from '../../i18n';
import { Select, SelectItem } from '../../component/Select';
import { Menu, MenuItem, Separator } from '../../component/Menu';
import { MenuTrigger, Pressable, RootMenuTriggerStateContext } from 'react-aria-components/Menu';
import { Popover } from '../../component/Popover';
import { ColorPicker } from '../../component/ColorPicker';
import { TextField } from '../../component/TextField';
import type { WorksheetType } from '../../types';

interface Props {
  sheetList: WorksheetType[];
  currentSheetId: string;
  children: React.ComponentProps<typeof Pressable>['children'];
  onMenuOpen: () => void;
  editSheetName: () => void;
}

function SheetTabColorPicker() {
  const { controller } = useExcel();
  const triggerState = useContext(RootMenuTriggerStateContext);
  if (!triggerState) {
    throw new Error('SheetTabColorPicker must be rendered inside a MenuTrigger');
  }
  return (
    <ColorPicker
      onChange={(color) => {
        controller.updateSheetInfo({ tabColor: color.toString('hex') });
        triggerState.close();
      }}
      label={i18n.t('tab-color')}
      data-testid="sheet-bar-context-menu-tab-color"
    />
  );
}

export const SheetBarContextMenu: React.FunctionComponent<Props> = memo(
  ({ children, sheetList, currentSheetId, onMenuOpen, editSheetName }) => {
    const { controller } = useExcel();
    const sheetProtected = sheetList.find((v) => v.sheetId === currentSheetId)?.isProtected;

    const visibleSheets = useMemo(() => sheetList.filter((v) => !v.isHide), [sheetList]);
    const currentIndex = visibleSheets.findIndex((v) => v.sheetId === currentSheetId);
    const moveSheet = (offset: -1 | 1) => {
      if (currentIndex < 0) return;
      // Moving right means placing the sheet before the one after its right neighbour.
      const target = visibleSheets[currentIndex + (offset === 1 ? 2 : -1)];
      controller.moveSheet(currentSheetId, target?.sheetId);
    };
    const { toast: queue } = useEditorStores();
    const [isOpen, onOpenChange] = useState(false);
    const [sheetId, setSheetId] = useState('');
    const [passwordDialog, setPasswordDialog] = useState<'protect' | 'unprotect' | null>(null);
    const [password, setPassword] = useState('');
    const [verifying, setVerifying] = useState(false);
    const hideSheetList = useMemo(() => {
      return sheetList
        .filter((v) => v.isHide)
        .map((item) => ({
          value: String(item.sheetId),
          label: item.name,
        }));
    }, [sheetList]);
    const handleUnhide = () => {
      const t = String(hideSheetList[0]?.value) || '';
      setSheetId(t);
      onOpenChange(true);
    };
    return (
      <Fragment>
        <MenuTrigger
          trigger="contextMenu"
          onOpenChange={(open) => {
            if (open) onMenuOpen();
          }}
        >
          <Pressable>{children}</Pressable>
          <Popover hideArrow shouldSkipAnimation>
            <Menu aria-label="Sheet Bar Context Menu" data-testid="sheet-bar-context-menu">
              <MenuItem
                data-testid="sheet-bar-context-menu-insert"
                onPress={() => {
                  controller.addSheet();
                }}
                textValue={i18n.t('insert')}
              >
                {i18n.t('insert')}
              </MenuItem>
              <MenuItem
                data-testid="sheet-bar-context-menu-delete"
                onPress={() => {
                  controller.deleteSheet();
                }}
                textValue={i18n.t('delete')}
              >
                {i18n.t('delete')}
              </MenuItem>
              <MenuItem
                data-testid="sheet-bar-context-menu-rename"
                onPress={() => {
                  editSheetName();
                }}
                textValue={i18n.t('rename')}
              >
                {i18n.t('rename')}
              </MenuItem>
              <MenuItem
                data-testid="sheet-bar-context-menu-duplicate"
                onPress={() => {
                  controller.duplicateSheet();
                }}
                textValue={i18n.t('duplicate')}
              >
                {i18n.t('duplicate')}
              </MenuItem>
              <Separator />
              <MenuItem
                data-testid="sheet-bar-context-menu-move-left"
                isDisabled={currentIndex <= 0}
                onPress={() => moveSheet(-1)}
                textValue={i18n.t('move-left')}
              >
                {i18n.t('move-left')}
              </MenuItem>
              <MenuItem
                data-testid="sheet-bar-context-menu-move-right"
                isDisabled={currentIndex < 0 || currentIndex >= visibleSheets.length - 1}
                onPress={() => moveSheet(1)}
                textValue={i18n.t('move-right')}
              >
                {i18n.t('move-right')}
              </MenuItem>
              <Separator />
              <MenuItem
                data-testid="sheet-bar-context-menu-tab-color"
                textValue={i18n.t('tab-color')}
                shouldCloseOnSelect={false}
              >
                <SheetTabColorPicker />
              </MenuItem>
              <Separator />
              <MenuItem
                data-testid="sheet-bar-context-menu-hide"
                onPress={() => {
                  controller.hideSheet();
                }}
                textValue={i18n.t('hide')}
              >
                {i18n.t('hide')}
              </MenuItem>
              <MenuItem
                data-testid="sheet-bar-context-menu-unhide"
                isDisabled={hideSheetList.length === 0}
                onPress={handleUnhide}
                textValue={i18n.t('unhide')}
              >
                {i18n.t('unhide')}
              </MenuItem>
              <Separator />
              <MenuItem
                data-testid="sheet-bar-context-menu-protect"
                onAction={() => {
                  const protectedNow = controller.isSheetProtected();
                  if (protectedNow && !controller.hasProtectionPassword()) {
                    controller.protectSheet(false);
                    return;
                  }
                  setPasswordDialog(protectedNow ? 'unprotect' : 'protect');
                }}
                textValue={i18n.t(sheetProtected ? 'unprotect-sheet' : 'protect-sheet')}
              >
                {i18n.t(sheetProtected ? 'unprotect-sheet' : 'protect-sheet')}
              </MenuItem>
            </Menu>
          </Popover>
        </MenuTrigger>
        <ConfirmDialog
          title={i18n.t('unhide-sheet')}
          isOpen={isOpen}
          onOpenChange={onOpenChange}
          onOk={() => {
            if (!sheetId) {
              queue.add({ title: i18n.t('sheet-id-can-not-be-empty') });
              return false;
            }
            controller.unhideSheet(sheetId);
            return true;
          }}
        >
          <Select
            data-testid="sheet-bar-context-menu-unhide-dialog-select"
            value={sheetId}
            onChange={(v) => {
              setSheetId(String(v));
            }}
            aria-label="Select sheet to unhide"
          >
            {hideSheetList.map((item) => (
              <SelectItem key={item.value} id={item.value} aria-label={item.label}>
                {item.label}
              </SelectItem>
            ))}
          </Select>
        </ConfirmDialog>
        <ConfirmDialog
          title={i18n.t(passwordDialog === 'unprotect' ? 'unprotect-sheet' : 'protect-sheet')}
          isOpen={passwordDialog !== null}
          onOpenChange={(open) => {
            if (!open) {
              setPasswordDialog(null);
              setPassword('');
            }
          }}
          onOk={() => {
            if (passwordDialog === 'protect') {
              controller.protectSheet(true, password);
              setPassword('');
              return true;
            }
            // Modern (SHA) hashes are verified asynchronously; keep the dialog open until then.
            if (verifying) return false;
            setVerifying(true);
            void controller.unprotectSheet(password).then((ok) => {
              setVerifying(false);
              if (!ok) return;
              setPassword('');
              setPasswordDialog(null);
            });
            return false;
          }}
        >
          <TextField
            label={i18n.t('password')}
            description={passwordDialog === 'protect' ? i18n.t('protect-password-hint') : undefined}
            value={password}
            onChange={setPassword}
            isDisabled={verifying}
            autoFocus
            inputProps={{
              'data-testid': 'sheet-protect-password',
              type: 'password',
            }}
          />
        </ConfirmDialog>
      </Fragment>
    );
  },
);
SheetBarContextMenu.displayName = 'SheetBarContextMenu';
