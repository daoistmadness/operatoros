import * as React from "react";
import { Input as PrimitiveInput } from "@operatoros/ui/components/input";
import { useFieldContext } from "@/components/ui/field";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, id, disabled, required, "aria-invalid": ariaInvalid, "aria-describedby": ariaDescribedBy, ...props }, ref) => {
  const field = useFieldContext();
  const invalid = ariaInvalid ?? field?.invalid;
  const describedBy = ariaDescribedBy || (field ? [field.descriptionId, field.invalid ? field.errorId : null].filter(Boolean).join(" ") : undefined);
  return <PrimitiveInput ref={ref} id={id || field?.controlId} disabled={disabled ?? field?.disabled} required={required ?? field?.required} aria-invalid={invalid || undefined} aria-describedby={describedBy} className={className} {...props} />;
});
Input.displayName = "Input";
