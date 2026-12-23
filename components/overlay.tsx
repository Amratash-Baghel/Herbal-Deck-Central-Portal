"use client";

import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * The full-screen layer behind a pop-up window. It lives on <body> because the
 * portal's glass panel has a backdrop-filter, and inside one `position: fixed`
 * means "fixed to the panel": on a long page the window opened off screen.
 * Only render it after something was opened; there is no <body> on the server.
 */
export function Overlay({ className = "z-[70]", children }: { className?: string; children: ReactNode }) {
  return createPortal(
    // Same scale as the frame it came from.
    <div style={{ zoom: "var(--s23-zoom, 1)" }} className={`fixed inset-0 flex items-center justify-center p-4 ${className}`}>
      {children}
    </div>,
    document.body,
  );
}
