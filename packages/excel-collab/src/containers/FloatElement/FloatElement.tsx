import React, { memo, Suspense } from 'react';
import styles from './FloatElement.module.css';
import type { FloatElementItem } from '../../containers/store';
import { FloatElementContextMenu } from './ContextMenu';
import { classnames } from '../../util';
import { ResizePosition } from './util';
import { IWindowSize } from '../../types';
import { Image } from './Image';
import { Shape } from './Shape';
import { ProgressCircle } from '../../component/ProgressCircle';
import { RotateCw } from 'lucide-react';
import i18n from '../../i18n';

const Chart = React.lazy(() => import('./Chart'));

type FloatElementProps = FloatElementItem & {
  active: boolean;
  resetResize: (size: IWindowSize) => void;
  pointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  resizeDown: (event: React.PointerEvent<HTMLDivElement>) => void;
};

export const FloatElement: React.FunctionComponent<FloatElementProps> = memo((props) => {
  const {
    top,
    left,
    active,
    width,
    height,
    type,
    imageAngle = 0,
    resetResize,
    pointerDown,
    resizeDown,
  } = props;

  let children: React.ReactNode = undefined;
  if (type === 'floating-picture') {
    children = <Image title={props.title} imageSrc={props.imageSrc!} uuid={props.uuid} />;
  } else if (type === 'shape') {
    children = <Shape {...props} />;
  } else if (type === 'chart') {
    children = (
      <Suspense
        fallback={
          <ProgressCircle value={60} size={64} isIndeterminate aria-label="Loading chart" />
        }
      >
        <Chart {...props} />
      </Suspense>
    );
  }
  if (!children) {
    return children;
  }
  return (
    <FloatElementContextMenu {...props} resetResize={resetResize}>
      <div
        onPointerDown={pointerDown}
        role="button"
        aria-label={
          props.title ||
          i18n.t(type === 'chart' ? 'chart' : type === 'shape' ? 'shape' : 'floating-picture')
        }
        className={classnames(styles['float-element'], {
          [styles['active']]: active,
          [styles['shape-element']]: type === 'shape',
        })}
        style={{
          transform: `translateX(${left}px) translateY(${top}px) ${
            type === 'floating-picture' || type === 'shape' ? `rotate(${imageAngle}deg)` : ''
          } `,
          width,
          height,
        }}
        data-testid="float-element"
        data-drawing-type={type}
      >
        {children}
        {active && (
          <React.Fragment>
            <div
              className={classnames(styles['resize-handler'], styles['top'])}
              data-position={ResizePosition.top}
              onPointerDown={resizeDown}
              data-testid="float-element-resize-top"
            >
              <div className={styles['scale-dot']}></div>
            </div>
            <div
              className={classnames(styles['resize-handler'], styles['top-right'])}
              data-position={ResizePosition.topRight}
              onPointerDown={resizeDown}
              data-testid="float-element-resize-top-right"
            >
              <div className={styles['scale-dot']}></div>
            </div>
            <div
              className={classnames(styles['resize-handler'], styles['top-left'])}
              data-position={ResizePosition.topLeft}
              onPointerDown={resizeDown}
              data-testid="float-element-resize-top-left"
            >
              <div className={styles['scale-dot']}></div>
            </div>
            <div
              className={classnames(styles['resize-handler'], styles['left'])}
              data-position={ResizePosition.left}
              onPointerDown={resizeDown}
              data-testid="float-element-resize-left"
            >
              <div className={styles['scale-dot']}></div>
            </div>
            <div
              className={classnames(styles['resize-handler'], styles['right'])}
              data-position={ResizePosition.right}
              onPointerDown={resizeDown}
              data-testid="float-element-resize-right"
            >
              <div className={styles['scale-dot']}></div>
            </div>
            <div
              className={classnames(styles['resize-handler'], styles['bottom-right'])}
              data-position={ResizePosition.bottomRight}
              onPointerDown={resizeDown}
              data-testid="float-element-resize-bottom-right"
            >
              <div className={styles['scale-dot']}></div>
            </div>
            <div
              className={classnames(styles['resize-handler'], styles['bottom-left'])}
              data-position={ResizePosition.bottomLeft}
              onPointerDown={resizeDown}
              data-testid="float-element-resize-bottom-left"
            >
              <div className={styles['scale-dot']}></div>
            </div>
            <div
              className={classnames(styles['resize-handler'], styles['bottom'])}
              data-position={ResizePosition.bottom}
              onPointerDown={resizeDown}
              data-testid="float-element-resize-bottom"
            >
              <div className={styles['scale-dot']}></div>
            </div>
            {(type === 'floating-picture' || type === 'shape') && (
              <div
                className={classnames(styles['resize-handler'], styles['rotate'])}
                data-position={ResizePosition.rotate}
                onPointerDown={resizeDown}
                data-testid="float-element-rotate"
              >
                <div className={styles['rotate-icon']}>
                  <RotateCw />
                </div>
              </div>
            )}
          </React.Fragment>
        )}
      </div>
    </FloatElementContextMenu>
  );
});
