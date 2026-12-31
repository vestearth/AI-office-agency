import React from 'react';
import { LOAD_FAILED, RETRY } from './officeText';

/** Catches a failed lazy load of the page's own file so the rest of the dashboard stays mounted. */
export class OfficeLoadBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="office-note">
        <p>{LOAD_FAILED}</p>
        <button type="button" className="office-btn" onClick={() => window.location.reload()}>{RETRY}</button>
      </div>
    );
  }
}
