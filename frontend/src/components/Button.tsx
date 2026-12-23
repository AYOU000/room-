import type { ComponentProps } from "react";

type Variant = "primary" | "accent" | "danger" | "outline";

const variantClass: Record<Variant, string> = {
  primary: "bg-ink text-white enabled:hover:bg-ink-hover",
  accent: "border border-olive bg-accent text-ink enabled:hover:bg-accent-hover",
  danger: "border border-danger-line bg-danger-bg text-danger enabled:hover:bg-danger-hover",
  outline: "border border-line-strong bg-card text-ink enabled:hover:border-ink enabled:hover:bg-surface",
};

type ButtonProps = ComponentProps<"button"> & { variant?: Variant };

export function Button({ variant = "primary", className = "", type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex min-h-11.5 items-center justify-center gap-2 rounded-lg px-4 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:border-line disabled:bg-sand disabled:text-muted ${variantClass[variant]} ${className}`}
      {...props}
    />
  );
}
