import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render } from '@testing-library/react';

import { StageDisplayPanel } from '../stage-display/StageDisplayPanel';
import { EMPTY_STAGE_DATA } from '../stage-display/useStageDisplayFeed';

const { slotPropsSeen } = vi.hoisted(() => ({ slotPropsSeen: {} as Record<string, unknown> }));

vi.mock('../../../plugin-host/extension-point-renderer', () => ({
  ExtensionPointRenderer: ({ slot, slotProps }: { slot: string; slotProps: unknown }) => {
    slotPropsSeen[slot] = slotProps;
    return <div data-testid={`slot-${slot}`} />;
  },
}));

describe('StageDisplayPanel · stage.display.card slotProps', () => {
  it('注入与 stage.display.overlay 一致的课堂上下文', () => {
    const data = { ...EMPTY_STAGE_DATA, stage: 'IN_CLASS_TEACHING' };

    render(<StageDisplayPanel lessonId="les_1" lessonTitle="力学" data={data} lang="zh" />);

    expect(slotPropsSeen['stage.display.card']).toEqual({
      lessonId: 'les_1',
      lessonTitle: '力学',
      stage: 'IN_CLASS_TEACHING',
      data,
      isFullscreen: false,
      lang: 'zh',
    });
  });
});
