import { Ticket } from "lucide-react"
import { cn } from "@/lib/utils"

// Isotipo de Onticket: el ticket sobre el color del club, con su brillo.
export function Isotipo({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "brillo-primario flex size-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-[color-mix(in_oklch,var(--primary),black_28%)] text-primary-foreground",
        className,
      )}
    >
      <Ticket className="size-[55%]" />
    </span>
  )
}

// Isotipo y nombre. El nombre se oculta en el menu lateral colapsado.
export function Marca({ className, grande = false }: { className?: string; grande?: boolean }) {
  return (
    <span className={cn("flex items-center gap-2", className)}>
      <Isotipo className={grande ? "size-11 rounded-xl" : undefined} />
      <span
        className={cn(
          "truncate font-display font-semibold tracking-tight group-data-[collapsible=icon]:hidden",
          grande ? "text-2xl" : "text-lg",
        )}
      >
        Onticket
      </span>
    </span>
  )
}
