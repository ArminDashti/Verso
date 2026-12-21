import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

let mockSingleModel = true;
let mockAppTitle: string | undefined = 'Verso';

jest.mock('~/hooks/Endpoint/useSingleModelAccess', () => ({
  __esModule: true,
  default: () => mockSingleModel,
}));

jest.mock('~/data-provider', () => ({
  useGetStartupConfig: () => ({ data: { appTitle: mockAppTitle } }),
}));

import { SingleModelLabelProvider, useSingleModelLabel } from '../SingleModelContext';

function Probe(): ReactNode {
  return <span data-testid="label">{useSingleModelLabel() ?? 'none'}</span>;
}

function renderProvider() {
  return render(
    <SingleModelLabelProvider>
      <Probe />
    </SingleModelLabelProvider>,
  );
}

describe('SingleModelLabelProvider', () => {
  beforeEach(() => {
    mockSingleModel = true;
    mockAppTitle = 'Verso';
  });

  it('provides the app title when the viewer has access to one model', () => {
    renderProvider();

    expect(screen.getByTestId('label')).toHaveTextContent('Verso');
  });

  it('falls back to the product name when appTitle is blank', () => {
    mockAppTitle = '   ';
    renderProvider();

    expect(screen.getByTestId('label')).toHaveTextContent('Verso');
  });

  it('provides no override when more than one model is accessible', () => {
    mockSingleModel = false;
    renderProvider();

    expect(screen.getByTestId('label')).toHaveTextContent('none');
  });
});
