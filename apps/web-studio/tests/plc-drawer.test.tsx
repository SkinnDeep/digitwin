// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { PlcTagDrawer } from '../src/plc/PlcTagDrawer.js';
import { useStudioStore } from '../src/state/studioStore.js';

describe('PlcTagDrawer', () => {
  it('imports RSLogix CSV bindings into SimModelDocument.plcTags', async () => {
    render(<PlcTagDrawer onApplyTagTable={() => {}} />);
    const textarea = screen.getByLabelText(/rslogix import/i);
    fireEvent.change(textarea, {
      target: { value: 'TYPE,SCOPE,NAME,DESCRIPTION,DATATYPE,SPECIFIER,ATTRIBUTES\nTAG,,PE_New,"New",BOOL,,\n' },
    });
    fireEvent.click(screen.getByRole('button', { name: /import rslogix tags/i }));
    expect(useStudioStore.getState().document.plcTags.some((t) => t.address === 'PE_New')).toBe(true);
  });
});
