import { Component, type ReactNode } from 'react';

/**
 * Contains a crash to the scene it happened in. A broken scene disappears and `onError` picks a
 * working one; playback, controls and the rest of the app carry on.
 */
export class SceneBoundary extends Component<
  { children: ReactNode; onError: (error: unknown) => void },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: unknown) {
    this.props.onError(error);
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}
