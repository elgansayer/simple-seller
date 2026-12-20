import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let friendly = 'Something unexpected happened while loading your items.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string };
      if (parsed?.error?.includes('permission')) {
        friendly =
          'We could not access your saved items right now. Please sign out and sign back in with your Google account.';
      }
    } catch {
      if (error.message && error.message.length < 180) {
        friendly = error.message;
      }
    }
    return { hasError: true, message: friendly };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="mx-auto my-12 max-w-2xl rounded-xl border border-[#D6D3CD] bg-white p-8"
        >
          <h1 className="text-2xl font-bold text-[#111827]">Something went wrong</h1>
          <p className="mt-3 text-lg text-[#374151]">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-6 min-h-[48px] rounded-lg bg-[#14532D] px-6 py-3 text-lg font-semibold text-white hover:bg-[#0F3F22]"
          >
            Reload Simple Seller
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
