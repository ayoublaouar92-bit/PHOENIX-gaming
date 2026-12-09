import { ReactNode } from "react";
import { createPortal } from "react-dom";

/** Render modals on document.body so overflow parents (main scroll) cannot clip them. */
export default function ModalPortal({ children }: { children: ReactNode }) {
  if (typeof document === "undefined") return null;
  return createPortal(children, document.body);
}
