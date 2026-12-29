import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'Unexpected display error',
    };
  }

  componentDidCatch(error: unknown) {
    console.error('SkyTrace boundary caught:', error);
  }

  handleResetAndReload = () => {
    try {
      localStorage.removeItem('skytrace_location');
      localStorage.removeItem('skytrace_observations');
    } catch {
      // ignore
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen w-full flex-col items-center justify-center bg-[#02040b] px-6 text-center text-slate-100">
          <div className="max-w-md rounded-2xl border border-sky-400/30 bg-[#060c20] p-6 shadow-2xl">
            <p className="font-mono text-xs tracking-[0.22em] text-sky-300 uppercase">SkyTrace Recovery</p>
            <h1 className="mt-2 font-display text-2xl font-bold text-white">Observatory Needs a Quick Reset</h1>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              {this.state.message || 'A rendering interruption occurred while initializing the 3D scene.'}
            </p>
            <button
              onClick={this.handleResetAndReload}
              className="mt-5 rounded-xl bg-gradient-to-r from-sky-500 to-violet-600 px-5 py-2.5 text-xs font-semibold text-white hover:brightness-110"
            >
              Reset Cached State & Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

if (import.meta.env.PROD) {
  registerSW({ immediate: true });
} else if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((regs) => {
    regs.forEach((reg) => reg.unregister());
  });
}

createRoot(document.getElementById('root')!).render(
  <RootErrorBoundary>
    <App />
  </RootErrorBoundary>,
);
