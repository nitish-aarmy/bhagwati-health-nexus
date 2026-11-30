import * as React from "react";

import { cn } from "@/lib/utils";

type InputProps = React.ComponentProps<"input"> & {
  /** Keep the typed case (e.g. temporary passwords shown in clear text). */
  preserveCase?: boolean;
};

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, onChange, autoCapitalize, preserveCase = false, ...props }, ref) => {
    const normalizedType = type ?? "text";
    const shouldUppercase =
      !preserveCase &&
      ![
        "password",
        "email",
        "number",
        "tel",
        "date",
        "time",
        "datetime-local",
        "month",
        "week",
        "url",
      ].includes(normalizedType);

    return (
      <input
        type={type}
        autoCapitalize={autoCapitalize ?? (shouldUppercase ? "characters" : undefined)}
        className={cn(
          "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
          shouldUppercase && "uppercase placeholder:uppercase",
          className,
        )}
        ref={ref}
        onChange={(event) => {
          if (shouldUppercase) {
            const upper = event.target.value.toUpperCase();
            if (upper !== event.target.value) {
              event.target.value = upper;
            }
          }
          onChange?.(event);
        }}
        {...props}
      />
    );
  },
);
Input.displayName = "Input";

export { Input };
