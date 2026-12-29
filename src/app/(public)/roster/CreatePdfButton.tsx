"use client";
import { FileText } from "lucide-react";
import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/ui";

/**
 * Create PDF, unavailable once its form is sent, so a second press can't queue another PDF. Not
 * React Aria's isPending: its announcer leaves an unlabelled live node behind after the redirect.
 */
export function CreatePdfButton({ children }: { children: ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" icon={FileText} isUnavailable={pending}>
      {children}
    </Button>
  );
}
