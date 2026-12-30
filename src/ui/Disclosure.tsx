"use client";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { Button, Disclosure as AriaDisclosure, DisclosurePanel } from "react-aria-components";

export interface DisclosureProps {
  /** Says what opening it shows: "Show members for each month". */
  label: string;
  children: ReactNode;
}

/** Detail one level down (docs/design/principles.md): a button that shows and hides its panel, closed at first. */
export function Disclosure({ label, children }: DisclosureProps) {
  return (
    <AriaDisclosure className="ma-disclosure">
      <Button slot="trigger" className="ma-sort ma-disclosure-trigger">
        <ChevronDown className="ma-disclosure-icon" aria-hidden />
        {label}
      </Button>
      <DisclosurePanel className="ma-disclosure-panel">{children}</DisclosurePanel>
    </AriaDisclosure>
  );
}
