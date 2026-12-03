import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from '../Button';
import { Dialog, DialogTrigger } from '../Dialog';
import { NumberField } from '../NumberField';
import { Popover } from '../Popover';
import { ProgressCircle } from '../ProgressCircle';
import { Select, SelectItem } from '../Select';

afterEach(cleanup);

describe('component prop and interaction regressions', () => {
  it.each([16, 32])('uses numeric SVG geometry for a %spx progress circle', (size) => {
    const { container } = render(<ProgressCircle aria-label="Loading" value={50} size={size} />);
    expect(screen.getByRole('progressbar', { name: 'Loading' })).toHaveStyle({
      width: `${size}px`,
      height: `${size}px`,
    });
    const circles = container.querySelectorAll('circle');
    expect(circles).toHaveLength(2);
    for (const circle of circles) {
      expect(circle).toHaveAttribute('r', '14');
      expect(circle).toHaveAttribute('cx', '16');
      expect(circle).toHaveAttribute('cy', '16');
    }
    expect(circles[1]).toHaveAttribute('stroke-dashoffset', '50');
  });

  it('preserves indeterminate progress animation with valid SVG geometry', () => {
    const { container } = render(<ProgressCircle aria-label="Loading" isIndeterminate />);
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
    expect(container.querySelector('circle:last-child')).toHaveAttribute('stroke-dashoffset', '75');
    expect(container.querySelector('animateTransform')).toHaveAttribute(
      'repeatCount',
      'indefinite',
    );
  });

  it('passes NumberField placeholders to its input', () => {
    render(<NumberField label="Rows" placeholder="Enter row count" />);
    expect(screen.getByPlaceholderText('Enter row count')).toBeInTheDocument();
  });

  it('uses option labels, not opaque IDs, for Select keyboard typeahead', async () => {
    const onChange = vi.fn();
    render(
      <Select label="Fruit" onChange={onChange} defaultValue="1">
        <SelectItem id="1">Apple</SelectItem>
        <SelectItem id="2">Banana</SelectItem>
      </Select>,
    );
    await userEvent.setup().tab();
    await userEvent.setup().keyboard('b');
    expect(onChange).toHaveBeenCalledWith('2');
  });

  it.each(['string', 'function'] as const)('preserves %s Button class names', (kind) => {
    render(
      <Button
        aria-label="Save"
        className={kind === 'string' ? 'save-action' : () => 'save-action'}
      />,
    );
    expect(screen.getByRole('button', { name: 'Save' })).toHaveClass(
      'react-aria-Button',
      'button-base',
      'save-action',
    );
  });

  it('evaluates Popover className render props', async () => {
    render(
      <DialogTrigger>
        <Button aria-label="Details" />
        <Popover className={() => 'details-popover'}>
          <Dialog aria-label="Details">Details</Dialog>
        </Popover>
      </DialogTrigger>,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByRole('dialog').closest('.react-aria-Popover')).toHaveClass(
      'react-aria-Popover',
      'details-popover',
    );
  });
});
