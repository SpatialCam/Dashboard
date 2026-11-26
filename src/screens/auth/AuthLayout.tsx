import type { ReactNode } from 'react';

export function AuthLayout({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="auth">
      <div className="auth__brand">
        <span className="brand-mark" aria-hidden="true" />
        <span className="brand-name">SpatialCam</span>
      </div>
      <main className="auth__card">
        <h1 className="auth__title">{title}</h1>
        {children}
      </main>
      {footer ? <nav className="auth__footer">{footer}</nav> : null}
    </div>
  );
}
