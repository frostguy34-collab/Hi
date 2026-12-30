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
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error): void {
    console.error('Workspace error boundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#E5E8CE] p-6 text-[#172033]">
          <div className="w-full max-w-md rounded-2xl border border-[#C9CEB2] bg-[#F4F5E8] p-7 text-center">
            <h2 className="text-xl font-semibold">Something interrupted the studio</h2>
            <p className="mt-2 text-sm text-[#526058]">
              Your saved chats are safe. Reload the page to continue smoothly.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 rounded-lg bg-[#789575] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#5E785B] cursor-pointer"
            >
              Reload Studio
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
