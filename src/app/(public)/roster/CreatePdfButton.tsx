"use client";
import { FileText } from "lucide-react";
import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/ui";

/** Create PDF, pending while its form is sent, so a second press can't queue another PDF. */
export function CreatePdfButton({ children }: { children: ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" icon={FileText} isPending={pending}>
      {children}
    </Button>
  );
}
