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
    return {
      hasError: true,
      message: error.message || 'Something unexpected went wrong.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#FAF8F4] text-[#1C201E] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-[#E5E0D8] rounded-xl p-6 space-y-4">
            <h1 className="font-display text-2xl font-semibold text-[#1C201E]">
              Unable to load Home Ledger
            </h1>
            <p className="text-base text-[#525853]">
              A cloud sync or display issue interrupted this screen. Refreshing the page usually fixes it.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[48px] w-full px-5 py-2.5 rounded-lg bg-[#1E6B4B] text-white text-base font-semibold hover:bg-[#17543B] transition-colors"
            >
              Reload Page
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
