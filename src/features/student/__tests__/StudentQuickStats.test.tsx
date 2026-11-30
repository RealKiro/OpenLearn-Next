import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { StudentQuickStats } from '../StudentQuickStats';

afterEach(() => {
  cleanup();
});

describe('StudentQuickStats', () => {
  it('renders the four quick stat labels', () => {
    render(<StudentQuickStats studentDashboardData={{ classes: [], assignments: [], schedules: [] }} />);
    expect(screen.getByText('在读班级')).toBeTruthy();
    expect(screen.getByText('已完成作业')).toBeTruthy();
    expect(screen.getByText('待完成作业')).toBeTruthy();
    expect(screen.getByText('本周课节')).toBeTruthy();
  });
});
