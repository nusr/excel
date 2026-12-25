import React, { memo } from 'react';
import styles from './FloatElement.module.css';
import type { DrawingElement, ShapeType } from '../../types';

type Props = Pick<
  DrawingElement,
  | 'shapeType'
  | 'shapeText'
  | 'shapeFillColor'
  | 'shapeLineColor'
  | 'shapeLineWidth'
  | 'shapeTextColor'
  | 'shapeFontSize'
  | 'shapeFontBold'
  | 'shapeFontItalic'
  | 'shapeTextSpacing'
  | 'shapeTextRuns'
>;

const STAR_POINTS = Array.from({ length: 10 }, (_, index) => {
  const angle = -Math.PI / 2 + (index * Math.PI) / 5;
  const radius = index % 2 === 0 ? 48 : 20;
  return `${50 + radius * Math.cos(angle)},${50 + radius * Math.sin(angle)}`;
}).join(' ');

function geometry(type: ShapeType): React.ReactNode {
  switch (type) {
    case 'rect':
      return <rect x={1} y={1} width={98} height={98} />;
    case 'roundRect':
      return <rect x={1} y={1} width={98} height={98} rx={12} ry={12} />;
    case 'ellipse':
      return <ellipse cx={50} cy={50} rx={49} ry={49} />;
    case 'triangle':
      return <polygon points="50,2 98,98 2,98" />;
    case 'diamond':
      return <polygon points="50,2 98,50 50,98 2,50" />;
    case 'rightArrow':
      return <polygon points="2,30 58,30 58,8 98,50 58,92 58,70 2,70" />;
    case 'leftArrow':
      return <polygon points="98,30 42,30 42,8 2,50 42,92 42,70 98,70" />;
    case 'upArrow':
      return <polygon points="30,98 30,42 8,42 50,2 92,42 70,42 70,98" />;
    case 'downArrow':
      return <polygon points="30,2 30,58 8,58 50,98 92,58 70,58 70,2" />;
    case 'pentagon':
      return <polygon points="50,2 98,38 80,98 20,98 2,38" />;
    case 'hexagon':
      return <polygon points="25,2 75,2 98,50 75,98 25,98 2,50" />;
    case 'chevron':
      return <polygon points="2,2 72,2 98,50 72,98 2,98 28,50" />;
    case 'star5':
      return <polygon points={STAR_POINTS} />;
    case 'cloud':
      return (
        <path d="M25 72C10 72 4 56 17 47C10 33 26 24 37 31C42 15 66 15 70 33C85 27 97 39 92 52C104 58 98 74 84 74Z" />
      );
    case 'heart':
      return (
        <path d="M50 92C8 62 6 30 27 19C40 12 48 21 50 31C52 21 60 12 73 19C94 30 92 62 50 92Z" />
      );
    case 'textBox':
      return null;
  }
}

export const Shape: React.FunctionComponent<Props> = memo((props) => {
  const {
    shapeType = 'rect',
    shapeText = '',
    shapeFillColor,
    shapeLineColor,
    shapeLineWidth = 1,
    shapeTextColor,
    shapeFontSize = 12,
    shapeFontBold,
    shapeFontItalic,
    shapeTextSpacing,
    shapeTextRuns,
  } = props;
  const textBox = shapeType === 'textBox';
  const color = shapeTextColor || (shapeFillColor ? '#FFFFFF' : '#000000');
  return (
    <div className={styles['shape']}>
      <svg
        className={styles['shape-svg']}
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
        data-testid="float-element-shape"
        data-shape-type={shapeType}
      >
        <g
          fill={shapeFillColor || 'none'}
          stroke={shapeLineColor || 'none'}
          strokeWidth={Math.max(0, shapeLineWidth) * (4 / 3)}
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
        >
          {geometry(shapeType)}
        </g>
      </svg>
      {shapeText && (
        <div
          className={styles['shape-text']}
          data-testid="float-element-shape-text"
          style={{
            justifyContent: textBox ? 'flex-start' : 'center',
            alignItems: textBox ? 'flex-start' : 'center',
            textAlign: textBox ? 'left' : 'center',
            color,
            fontSize: Math.max(1, shapeFontSize) * (4 / 3),
            fontWeight: shapeFontBold ? 700 : 400,
            fontStyle: shapeFontItalic ? 'italic' : 'normal',
            letterSpacing: shapeTextSpacing ? shapeTextSpacing * (4 / 3) : undefined,
          }}
        >
          {shapeTextRuns && shapeTextRuns.length > 1
            ? shapeTextRuns.map((run, index) => (
                <span key={index} style={{ color: run.color || color }}>
                  {run.text}
                </span>
              ))
            : shapeText}
        </div>
      )}
    </div>
  );
});
Shape.displayName = 'Shape';
