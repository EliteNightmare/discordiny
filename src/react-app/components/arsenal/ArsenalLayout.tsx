import type { ReactNode } from "react";

import "./ArsenalLayout.css";

type ArsenalLayoutProps = {
  left: ReactNode;
  children: ReactNode;
  right?: ReactNode;
  rightLabel?: string;
};

function ArsenalLayout({
  left,
  children,
  right,
  rightLabel = "Global activity completions",
}: ArsenalLayoutProps) {
  return (
    <div className="arsenal-layout">
      <aside className="arsenal-layout-left">
        {left}
      </aside>

      <main className="arsenal-layout-main">
        {children}
      </main>

      <aside
        className="arsenal-layout-right"
        aria-label={rightLabel}
      >
        {right}
      </aside>
    </div>
  );
}

export default ArsenalLayout;
