// Lee QR con la camara trasera. Usa el BarcodeDetector del navegador
// (Chrome en Android) y, si no esta, jsQR sobre un canvas.
//
// La camara necesita contexto seguro (https o localhost).

type Detector = { detect(fuente: CanvasImageSource): Promise<{ rawValue: string }[]> }
type ConstructorDetector = new (opciones: { formats: string[] }) => Detector

export type Lector = { detener(): void }

export type ErrorCamara = "sin_permiso" | "sin_camara" | "no_soportado" | "otro"

export function mensajeErrorCamara(e: ErrorCamara): string {
  switch (e) {
    case "sin_permiso":
      return "No hay permiso para usar la cámara. Habilitalo en el candado de la barra de direcciones de Chrome."
    case "sin_camara":
      return "No se encontró una cámara."
    case "no_soportado":
      return "Este navegador no permite usar la cámara (hace falta Chrome con https)."
    default:
      return "No se pudo abrir la cámara."
  }
}

export function clasificarErrorCamara(e: unknown): ErrorCamara {
  const nombre = typeof e === "object" && e !== null && "name" in e ? String((e as { name: unknown }).name) : ""
  if (nombre === "NotAllowedError" || nombre === "SecurityError") return "sin_permiso"
  if (nombre === "NotFoundError" || nombre === "OverconstrainedError") return "sin_camara"
  return "otro"
}

async function crearDetector(): Promise<
  (fuente: HTMLVideoElement, lienzo: HTMLCanvasElement) => Promise<string | null>
> {
  const Nativo = (globalThis as { BarcodeDetector?: ConstructorDetector }).BarcodeDetector
  if (Nativo) {
    try {
      const d = new Nativo({ formats: ["qr_code"] })
      return async (video) => {
        const r = await d.detect(video)
        return r[0]?.rawValue ?? null
      }
    } catch {
      // formato no soportado: sigue con jsQR
    }
  }
  const { default: jsQR } = await import("jsqr")
  return async (video, lienzo) => {
    const ancho = video.videoWidth
    const alto = video.videoHeight
    if (!ancho || !alto) return null
    // Se lee a lo sumo 800 px de ancho: sobra para un QR y va rapido.
    const escala = Math.min(1, 800 / ancho)
    lienzo.width = Math.round(ancho * escala)
    lienzo.height = Math.round(alto * escala)
    const ctx = lienzo.getContext("2d", { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(video, 0, 0, lienzo.width, lienzo.height)
    const img = ctx.getImageData(0, 0, lienzo.width, lienzo.height)
    return jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" })?.data ?? null
  }
}

export async function iniciarLector(
  video: HTMLVideoElement,
  alLeer: (texto: string) => void,
  alFallar: (e: ErrorCamara) => void,
): Promise<Lector> {
  if (!navigator.mediaDevices?.getUserMedia) {
    alFallar("no_soportado")
    return { detener() {} }
  }
  let flujo: MediaStream
  try {
    flujo = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    })
  } catch (e) {
    alFallar(clasificarErrorCamara(e))
    return { detener() {} }
  }

  let activo = true
  video.srcObject = flujo
  video.setAttribute("playsinline", "true")
  video.muted = true
  await video.play().catch(() => {})

  const detectar = await crearDetector()
  const lienzo = document.createElement("canvas")
  let temporizador: ReturnType<typeof setTimeout> | undefined

  const ciclo = async () => {
    if (!activo) return
    try {
      if (video.readyState >= 2) {
        const texto = await detectar(video, lienzo)
        if (texto && activo) alLeer(texto)
      }
    } catch {
      // un cuadro que no se pudo leer: se sigue con el proximo
    }
    if (activo) temporizador = setTimeout(ciclo, 150)
  }
  void ciclo()

  return {
    detener() {
      activo = false
      if (temporizador) clearTimeout(temporizador)
      for (const pista of flujo.getTracks()) pista.stop()
      video.srcObject = null
    },
  }
}
