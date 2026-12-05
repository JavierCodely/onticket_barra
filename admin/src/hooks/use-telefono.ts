import { useEffect, useState } from "react"

// Ancho de telefono (menos de 768 px, el md de Tailwind). A diferencia de
// useIsMobile (de shadcn, empieza en false), arranca con el ancho real: en
// el telefono no se dibuja primero la version de escritorio.
export const ANCHO_TELEFONO = 768

const esTelefono = () => typeof window !== "undefined" && window.innerWidth < ANCHO_TELEFONO

export function useTelefono(): boolean {
  const [telefono, setTelefono] = useState(esTelefono)
  useEffect(() => {
    const cambio = () => setTelefono(esTelefono())
    window.addEventListener("resize", cambio)
    cambio()
    return () => window.removeEventListener("resize", cambio)
  }, [])
  return telefono
}
