import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Slot } from "radix-ui"

import { cn } from "@/lib/utils"

/**
 * Knop volgens BRAND.md §6: 40px hoog (compact 32, groot 48), radius md, Figtree 600 15px.
 * De focusring komt uit globals.css (:focus-visible); zet hier nooit outline-none.
 * - accent: spaarzaam, hoogstens één per scherm.
 * - destructive: altijd met een bevestiging.
 * - outline is gelijk aan secondary, omdat andere shadcn-componenten die naam gebruiken.
 */
const secundair =
  "border-primary bg-surface text-primary hover:bg-primary-subtle aria-expanded:bg-primary-subtle"

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center rounded-md border-[1.5px] border-transparent text-[15px] leading-5 font-semibold whitespace-nowrap transition-colors duration-150 select-none disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-on-primary hover:bg-primary-hover",
        secondary: secundair,
        outline: secundair,
        ghost:
          "text-primary hover:bg-primary-subtle aria-expanded:bg-primary-subtle",
        accent: "bg-accent-strong text-on-accent hover:bg-accent-strong/90",
        // Wit en niet text-inverse: de statuskleuren schakelen niet mee met de donkere modus.
        destructive: "bg-destructive text-wit hover:bg-destructive/90",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-10 gap-2 px-4",
        sm: "h-8 gap-1.5 px-3",
        lg: "h-12 gap-2 px-6 [&_svg:not([class*='size-'])]:size-5",
        icon: "size-10",
        "icon-sm": "size-8",
        "icon-lg": "size-12 [&_svg:not([class*='size-'])]:size-5",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
