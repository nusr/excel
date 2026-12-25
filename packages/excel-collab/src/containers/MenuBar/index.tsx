import React, { memo, useCallback, useState, useEffect, useRef } from 'react';
import {
  importExcel,
  exportExcel,
  EXPORT_EXTENSIONS,
  IMPORT_ACCEPT,
  type ExportExtension,
  exportPDF,
} from '../Excel';
import { PageSetupDialog } from '../Excel/PageSetupDialog';
import { PrintPreviewDialog } from '../Excel/PrintPreviewDialog';
import { WorkbookProtectionDialog } from '../Excel/WorkbookProtectionDialog';
import styles from './index.module.css';
import { Theme } from './Theme';
import i18n from '../../i18n';
import { I18N } from './I18N';
import { saveAs } from '../../util';
import { useExcel, useEditorStores, useCoreStore } from '../store';
import { useEditorRoot } from '../hooks';
import { User } from './User';
import { File } from './File';
import { v4 } from 'uuid';
import { MenuTrigger, SubmenuTrigger, Menu, MenuItem } from '../../component/Menu';
import { Button } from '../../component/Button';
import { ToggleButton } from '../../component/ToggleButton';
import { FileTrigger } from '../../component/FileTrigger';
import { Undo, Redo } from 'lucide-react';
import { RibbonTabBar } from './RibbonTabBar';

type Props = {
  leftChildren?: React.ReactNode;
  rightChildren?: React.ReactNode;
};

export const MenuBarContainer: React.FunctionComponent<Props> = memo(
  ({ leftChildren, rightChildren }) => {
    const { controller, provider } = useExcel();
    const { toast: queue } = useEditorStores();
    const rootRef = useEditorRoot<HTMLDivElement>();
    const [visible, setVisible] = useState(false);
    const [fileMenuOpen, setFileMenuOpen] = useState(false);
    const [skipFileMenuAnimation, setSkipFileMenuAnimation] = useState(false);
    const [pageSetupOpen, setPageSetupOpen] = useState(false);
    const [printPreviewOpen, setPrintPreviewOpen] = useState(false);
    const [workbookProtectionOpen, setWorkbookProtectionOpen] = useState(false);
    const isWorkbookProtected = useCoreStore((s) => s.isWorkbookProtected);
    const canUndo = useCoreStore((s) => s.canUndo);
    const canRedo = useCoreStore((s) => s.canRedo);
    const importVersion = useRef(0);
    const importInput = useRef<HTMLInputElement>(null);
    useEffect(
      () => () => {
        importVersion.current++;
      },
      [controller],
    );
    const handleExportExcel = useCallback(
      async (format: ExportExtension) => {
        try {
          await exportExcel(`excel_${Date.now()}`, controller, format);
        } catch (error) {
          queue.add({
            title: i18n.t('export-failed', {
              message: error instanceof Error ? error.message : String(error),
            }),
          });
        }
      },
      [controller, queue],
    );
    const handleExportPDF = useCallback(async () => {
      try {
        await exportPDF(`excel_${Date.now()}`, controller, provider);
      } catch (error) {
        queue.add({
          title: i18n.t('export-failed', {
            message: error instanceof Error ? error.message : String(error),
          }),
        });
      }
    }, [controller, provider, queue]);
    const handleImportExcel = useCallback(
      async (files: FileList | null) => {
        const file = files?.[0];
        if (!file) {
          return;
        }
        setSkipFileMenuAnimation(true);
        setFileMenuOpen(false);
        const version = ++importVersion.current;
        try {
          const model = await importExcel(file);
          if (version === importVersion.current) controller.fromJSON(model);
        } catch (error) {
          if (version === importVersion.current)
            queue.add({
              title: i18n.t('import-failed', {
                message: error instanceof Error ? error.message : String(error),
              }),
            });
        } finally {
          if (importInput.current) {
            importInput.current.value = '';
            importInput.current.blur();
          }
        }
      },
      [controller, queue],
    );
    const handleExportJSON = useCallback(() => {
      const blob = new Blob([JSON.stringify(controller.toJSON())], {
        type: 'application/json',
      });
      saveAs(blob, `excel_${Date.now()}.json`);
    }, [controller]);
    const handleAddDocument = useCallback(() => {
      const docId = v4();
      provider?.addDocument?.(docId);
    }, [provider]);
    return (
      <div className={styles['menubar-container']} data-testid="menubar" ref={rootRef}>
        <div className={styles['menubar-menu']}>
          <MenuTrigger
            data-testid="menubar-excel"
            isOpen={fileMenuOpen}
            onOpenChange={(open) => {
              if (open) setSkipFileMenuAnimation(false);
              setFileMenuOpen(open);
            }}
            shouldSkipAnimation={skipFileMenuAnimation}
          >
            <Button
              variant="quiet"
              data-testid="menubar-excel-trigger"
              aria-label="Excel Menu Trigger"
            >
              {i18n.t('file')}
            </Button>
            <Menu aria-label="Excel Menu">
              <MenuItem
                data-testid="menubar-new-excel"
                onPress={handleAddDocument}
                textValue={i18n.t('new-file')}
              >
                {i18n.t('new-file')}
              </MenuItem>
              <MenuItem
                data-testid="menubar-rename-excel"
                onPress={() => setVisible(true)}
                textValue={i18n.t('rename-file')}
              >
                {i18n.t('rename-file')}
              </MenuItem>

              <MenuItem
                data-testid="menubar-import-excel"
                onAction={() => importInput.current?.click()}
                textValue={i18n.t('import', { format: 'File' })}
              >
                {i18n.t('import', { format: 'File' })}
              </MenuItem>
              <MenuItem
                data-testid="menubar-page-setup"
                onPress={() => setPageSetupOpen(true)}
                textValue={i18n.t('page-setup')}
              >
                {i18n.t('page-setup')}
              </MenuItem>
              <MenuItem
                data-testid="menubar-print-preview"
                onPress={() => setPrintPreviewOpen(true)}
                textValue={i18n.t('page-print-preview')}
              >
                {i18n.t('page-print-preview')}
              </MenuItem>
              <MenuItem
                data-testid="menubar-workbook-protection"
                onPress={() => setWorkbookProtectionOpen(true)}
                textValue={i18n.t(isWorkbookProtected ? 'unprotect-workbook' : 'protect-workbook')}
              >
                {i18n.t(isWorkbookProtected ? 'unprotect-workbook' : 'protect-workbook')}
              </MenuItem>
              <SubmenuTrigger data-testid="menubar-export-more">
                <MenuItem textValue={i18n.t('export', { format: '...' })}>
                  {i18n.t('export', { format: '...' })}
                </MenuItem>
                <Menu aria-label="Export Menu">
                  {EXPORT_EXTENSIONS.map((ext) => (
                    <MenuItem
                      key={ext}
                      data-testid={`menubar-export-more-${ext}`}
                      onPress={() => handleExportExcel(ext)}
                      textValue={ext.toUpperCase()}
                    >
                      {ext.toUpperCase()}
                    </MenuItem>
                  ))}
                  <MenuItem
                    data-testid="menubar-export-more-pdf"
                    onPress={handleExportPDF}
                    textValue={i18n.t('export', { format: 'PDF' })}
                  >
                    {i18n.t('export', { format: 'PDF' })}
                  </MenuItem>

                  <MenuItem
                    data-testid="menubar-export-json"
                    onPress={handleExportJSON}
                    key="json"
                    textValue="JSON"
                  >
                    JSON
                  </MenuItem>
                </Menu>
              </SubmenuTrigger>
            </Menu>
          </MenuTrigger>
          <FileTrigger
            ref={importInput}
            acceptedFileTypes={IMPORT_ACCEPT.split(',')}
            onSelect={handleImportExcel}
            data-testid="menubar-import-input"
          >
            <Button aria-label="Open file picker" style={{ display: 'none' }} />
          </FileTrigger>
          <RibbonTabBar />
          <div className={styles['menubar-quick-access']}>
            <ToggleButton
              isDisabled={!canUndo}
              onClick={() => controller.undo()}
              data-testid="menubar-undo"
              aria-label="Undo"
            >
              <Undo />
            </ToggleButton>
            <ToggleButton
              isDisabled={!canRedo}
              onClick={() => controller.redo()}
              data-testid="menubar-redo"
              aria-label="Redo"
            >
              <Redo />
            </ToggleButton>
          </div>
          <div className={styles['menubar-document']}>
            <File visible={visible} setVisible={setVisible} />
          </div>
          {leftChildren}
        </div>
        {rightChildren}
        <User />
        <I18N />
        <Theme />
        <PageSetupDialog
          controller={controller}
          isOpen={pageSetupOpen}
          onOpenChange={setPageSetupOpen}
        />
        <PrintPreviewDialog
          controller={controller}
          isOpen={printPreviewOpen}
          onOpenChange={setPrintPreviewOpen}
        />
        <WorkbookProtectionDialog
          controller={controller}
          isOpen={workbookProtectionOpen}
          onOpenChange={setWorkbookProtectionOpen}
        />
      </div>
    );
  },
);

MenuBarContainer.displayName = 'MenuBarContainer';

export default MenuBarContainer;
