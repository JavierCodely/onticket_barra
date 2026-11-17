import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"
import { cn } from "@/lib/utils"
import { limpiarNumero, type SoloNumeros } from "@/lib/numeros"

// Sin autocompletado por defecto: el navegador no sugiere lo que se
// escribio antes (lo pidio el duenio del proyecto). El login lo pide
// explicito para que funcionen los gestores de contrasenias.
// Con inputMode "numeric" o "decimal" (o soloNumeros) el campo descarta
// lo que no sea un numero: la letra no llega a escribirse.
function Input({
  className,
  type,
  autoComplete = "off",
  soloNumeros,
  onChange,
  ...props
}: React.ComponentProps<"input"> & { soloNumeros?: SoloNumeros }) {
  const tipo: SoloNumeros | undefined =
    soloNumeros ?? (props.inputMode === "numeric" ? "entero" : props.inputMode === "decimal" ? "decimal" : undefined)
  const alCambiar: React.ChangeEventHandler<HTMLInputElement> | undefined =
    tipo && onChange
      ? (e) => {
          const limpio = limpiarNumero(e.target.value, tipo)
          if (limpio !== e.target.value) {
            // Si no cambio nada util (solo se tipeo una letra), no se avisa:
            // el campo controlado vuelve a mostrar lo que tenia.
            if (limpio === String(props.value ?? "")) {
              e.target.value = limpio
              return
            }
            e.target.value = limpio
          }
          onChange(e)
        }
      : onChange
  return (
    <InputPrimitive
      type={type}
      autoComplete={autoComplete}
      data-slot="input"
      className={cn(
        "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className,
      )}
      onChange={alCambiar}
      {...props}
    />
  )
}

export { Input }
