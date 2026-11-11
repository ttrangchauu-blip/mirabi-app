import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SpaceSwitcher } from '../src/screens/life/LifeHub';
import { spacesFor } from '../src/screens/life/spaces';

describe('the places dock', () => {
  it('keeps every place as a tab with its name for screen readers; only the chosen one is selected', () => {
    const onChange = jest.fn();
    render(<SpaceSwitcher space="explore" onChange={onChange} spaces={spacesFor(true)} />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((x) => x.props.accessibilityLabel)).toEqual(['Nhà của pet', 'Vườn nhà', 'Khám phá', 'Bạn bè', 'Tinh thần']);
    expect(tabs.map((x) => x.props.accessibilityState.selected)).toEqual([false, false, true, false, false]);
    fireEvent.press(screen.getByRole('tab', { name: 'Vườn nhà' }));
    expect(onChange).toHaveBeenCalledWith('garden');
  });

  it('a long press shows the place\'s name for a moment, and changes nothing', () => {
    jest.useFakeTimers();
    try {
      const onChange = jest.fn();
      render(<SpaceSwitcher space="explore" onChange={onChange} spaces={spacesFor(true)} />);
      fireEvent(screen.getByTestId('space-spirit'), 'longPress');
      expect(screen.getByTestId('space-tip')).toBeTruthy();
      expect(screen.getByTestId('space-tip')).toHaveTextContent('Tinh thần');
      expect(onChange).not.toHaveBeenCalled();
      act(() => { jest.advanceTimersByTime(1500); });
      expect(screen.queryByTestId('space-tip')).toBeNull();
    } finally { jest.useRealTimers(); }
  });

  it('keeps the friends badge on its icon', () => {
    render(<SpaceSwitcher space="home" onChange={() => {}} badges={{ friends: 3 }} />);
    expect(screen.getByTestId('space-badge-friends')).toHaveTextContent('3');
    expect(screen.getByRole('tab', { name: 'Bạn bè' }).props.accessibilityValue).toEqual({ text: '3 đang chờ' });
  });
});
