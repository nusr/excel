import { useRef, memo, useCallback, useEffect } from 'react';
import { Button } from '../../component/Button';
import { Menu, MenuItem, MenuTrigger } from '../../component/Menu';
import { SHAPE_TYPE_LIST, getImageSize, convertFileToTextOrBase64, toIRange } from '../../util';
import i18n, { type TranslationKeys } from '../../i18n';
import { useExcel, useEditorStores } from '../store';
import { v4 } from 'uuid';
import { FileTrigger } from 'react-aria-components/FileTrigger';
import type { ShapeType } from '../../types';

export const InsertFloatingPicture = memo(() => {
  const { controller, provider } = useExcel();
  const { toast: queue } = useEditorStores();
  const ref = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    [controller],
  );

  const handleImport = useCallback(
    async (files: FileList | null) => {
      const clearUpdate = () => {
        if (ref.current) {
          ref.current.value = '';
          ref.current.blur();
        }
      };
      const file = files?.[0];
      if (!file) {
        return;
      }
      const maxSizeInBytes = 25 * 1024 * 1024;
      if (file.size > maxSizeInBytes) {
        queue.add({ title: 'max image file size 25MB' });
        clearUpdate();
        return;
      }
      const range = { ...controller.getActiveRange().range };
      const version = generation.current;
      try {
        const fileName = file.name.replace(/\.[^.]+$/, '');
        const base64 = await convertFileToTextOrBase64(file, true);
        if (!base64 || version !== generation.current) return;
        const size = await getImageSize(base64);
        let imageSrc = base64;
        if (provider?.uploadFile) {
          imageSrc = await provider.uploadFile(controller.getHooks().doc.guid, file, base64);
        }
        if (version !== generation.current) return;
        if (!imageSrc) {
          queue.add({ title: 'choose image file' });
          return;
        }
        if (!controller.getSheetInfo(range.sheetId)) return;
        controller.addDrawing({
          width: size.width,
          height: size.height,
          originHeight: size.height,
          originWidth: size.width,
          title: fileName,
          type: 'floating-picture',
          uuid: v4(),
          imageSrc,
          sheetId: range.sheetId,
          fromRow: range.row,
          fromCol: range.col,
          marginX: 0,
          marginY: 0,
        });
      } catch (error) {
        if (version === generation.current)
          queue.add({
            title: i18n.t('import-failed', {
              message: error instanceof Error ? error.message : String(error),
            }),
          });
      } finally {
        clearUpdate();
      }
    },
    [provider, controller, queue],
  );
  return (
    <FileTrigger
      ref={ref}
      acceptedFileTypes={['image/*']}
      onSelect={handleImport}
      data-testid="toolbar-floating-picture-input"
    >
      <Button data-testid="toolbar-floating-picture" aria-label="Floating Picture">
        {i18n.t('floating-picture')}
      </Button>
    </FileTrigger>
  );
});
InsertFloatingPicture.displayName = 'InsertFloatingPicture';

export const InsertChart = memo(() => {
  const { controller } = useExcel();
  const handleClick = useCallback(async () => {
    const range = controller.getActiveRange().range;
    controller.addDrawing({
      width: 400,
      height: 300,
      originHeight: 300,
      originWidth: 400,
      title: i18n.t('chart-title'),
      type: 'chart',
      uuid: v4(),
      sheetId: range.sheetId,
      fromRow: range.row,
      fromCol: range.col,
      chartRange: toIRange(range),
      chartType: 'line',
      marginX: 0,
      marginY: 0,
    });
  }, [controller]);

  return (
    <Button data-testid="toolbar-chart" onPress={handleClick} aria-label="Chart">
      {i18n.t('chart')}
    </Button>
  );
});

InsertChart.displayName = 'InsertChart';

const SHAPE_SIZE: Record<ShapeType, { width: number; height: number }> = {
  rect: { width: 140, height: 90 },
  roundRect: { width: 140, height: 90 },
  ellipse: { width: 140, height: 90 },
  triangle: { width: 120, height: 100 },
  diamond: { width: 120, height: 100 },
  rightArrow: { width: 160, height: 80 },
  leftArrow: { width: 160, height: 80 },
  upArrow: { width: 80, height: 160 },
  downArrow: { width: 80, height: 160 },
  pentagon: { width: 120, height: 110 },
  hexagon: { width: 130, height: 100 },
  chevron: { width: 140, height: 80 },
  star5: { width: 110, height: 110 },
  cloud: { width: 140, height: 100 },
  heart: { width: 110, height: 100 },
  textBox: { width: 180, height: 60 },
};

function useInsertShape() {
  const { controller } = useExcel();
  return useCallback(
    (shapeType: ShapeType) => {
      const range = controller.getActiveRange().range;
      const { width, height } = SHAPE_SIZE[shapeType];
      const textBox = shapeType === 'textBox';
      controller.addDrawing({
        width,
        height,
        originWidth: width,
        originHeight: height,
        title: i18n.t(textBox ? 'text-box' : 'shape'),
        type: 'shape',
        uuid: v4(),
        sheetId: range.sheetId,
        fromRow: range.row,
        fromCol: range.col,
        marginX: 0,
        marginY: 0,
        imageAngle: 0,
        shapeType,
        shapeText: textBox ? i18n.t('text-box') : '',
        shapeFillColor: textBox ? '' : '#5B9BD5',
        shapeLineColor: textBox ? '' : '#41719C',
        shapeLineWidth: 1,
        shapeTextColor: textBox ? '#000000' : '#FFFFFF',
        shapeFontSize: 12,
      });
    },
    [controller],
  );
}

export const InsertShape = memo(() => {
  const insertShape = useInsertShape();
  return (
    <MenuTrigger>
      <Button data-testid="toolbar-shape" aria-label={i18n.t('shape')}>
        {i18n.t('shape')}
      </Button>
      <Menu aria-label={i18n.t('shape')}>
        {SHAPE_TYPE_LIST.filter((item) => item.value !== 'textBox').map((item) => (
          <MenuItem
            key={item.value}
            id={item.value}
            data-testid={`toolbar-shape-${item.value}`}
            textValue={i18n.t(item.label as TranslationKeys)}
            onAction={() => insertShape(item.value)}
          >
            {i18n.t(item.label as TranslationKeys)}
          </MenuItem>
        ))}
      </Menu>
    </MenuTrigger>
  );
});
InsertShape.displayName = 'InsertShape';

export const InsertTextBox = memo(() => {
  const insertShape = useInsertShape();
  return (
    <Button
      data-testid="toolbar-text-box"
      aria-label={i18n.t('text-box')}
      onPress={() => insertShape('textBox')}
    >
      {i18n.t('text-box')}
    </Button>
  );
});
InsertTextBox.displayName = 'InsertTextBox';
