import { CircleCheck, CircleX, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export type AlertTone = "info" | "success" | "warning" | "danger";

const tones: Record<AlertTone, { icon: LucideIcon; role: "status" | "alert" }> = {
  info: { icon: Info, role: "status" },
  success: { icon: CircleCheck, role: "status" },
  warning: { icon: TriangleAlert, role: "alert" },
  danger: { icon: CircleX, role: "alert" },
};

export interface AlertProps {
  tone: AlertTone;
  /** What happened. */
  title: ReactNode;
  /** What to do, in one or two sentences. */
  children?: ReactNode;
  /** An optional link or button. */
  action?: ReactNode;
}

export function Alert({ tone, title, children, action }: AlertProps) {
  const { icon: Icon, role } = tones[tone];
  return (
    <div role={role} className={`ma-alert ma-alert-${tone}`}>
      <Icon className="ma-icon" aria-hidden />
      <div>
        <p className="ma-alert-title">{title}</p>
        {/* A div, so a body may hold paragraphs, lists and links as well as text. */}
        {children && <div className="ma-alert-body">{children}</div>}
        {action && <div className="ma-alert-action">{action}</div>}
      </div>
    </div>
  );
}
