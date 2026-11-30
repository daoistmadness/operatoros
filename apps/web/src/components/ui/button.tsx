import * as React from "react";
import type { VariantProps } from "class-variance-authority";
import { buttonVariants } from "@operatoros/ui/components/button";
import { cn } from "@/lib/utils";

export { buttonVariants };

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, type = "button", ...props }, ref) => <button ref={ref} type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />);
Button.displayName = "Button";
