"use client";
import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/ui";

/** The page's Save, unavailable and saying so while its form is sent, so a second press does nothing. */
export function SaveButton({ children, saving }: { children: ReactNode; saving: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="primary" isUnavailable={pending}>
      {pending ? saving : children}
    </Button>
  );
}
