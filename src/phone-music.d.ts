import type * as React from 'react';
import type * as jsxRuntime from 'react/jsx-runtime';

type Props = {
  R: typeof React;
  i: typeof jsxRuntime;
  request: (path: string, body?: object) => Promise<unknown>;
};

export function PhoneMusic(props: Props & { model: string }): React.ReactElement;
export function AcePhone(props: Props): React.ReactElement;
