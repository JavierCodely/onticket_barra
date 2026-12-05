import { useMemo } from "react"
import qrcode from "qrcode-generator"

// Dibuja el QR dinamico de Mercado Pago (texto EMVCo que devuelve la orden).
// Siempre negro sobre blanco, tambien en modo oscuro: asi lo leen todas las
// camaras. El texto no es secreto: es lo que escanea el cliente.
export function caminoQr(texto: string): { tamano: number; d: string } {
  const qr = qrcode(0, "M")
  qr.addData(texto)
  qr.make()
  const n = qr.getModuleCount()
  let d = ""
  for (let fila = 0; fila < n; fila++) {
    for (let col = 0; col < n; col++) {
      if (qr.isDark(fila, col)) d += `M${col + 4} ${fila + 4}h1v1h-1z`
    }
  }
  return { tamano: n + 8, d }
}

export function QrPago({ texto, etiqueta }: { texto: string; etiqueta: string }) {
  const { tamano, d } = useMemo(() => caminoQr(texto), [texto])
  return (
    <svg
      role="img"
      aria-label={etiqueta}
      viewBox={`0 0 ${tamano} ${tamano}`}
      shapeRendering="crispEdges"
      className="aspect-square w-full max-w-72 rounded-lg"
    >
      <rect width={tamano} height={tamano} fill="#ffffff" />
      <path d={d} fill="#000000" />
    </svg>
  )
}
