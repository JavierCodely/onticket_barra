import { useEffect, useState, type FormEvent } from "react"
import type { SupabaseClient } from "@supabase/supabase-js"
import { LocateFixed } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { enArgentina, leerCoordenadas, textoCoordenadas } from "@/lib/coordenadas"
import {
  crearSucursalMp,
  editarSucursalMp,
  ErrorMp,
  listarSucursalesMp,
  type LugarMp,
  type SucursalMp,
} from "@/lib/datos"

// Local (sucursal) del club en Mercado Pago. Las cajas de Mercado Pago cuelgan
// de una sucursal: antes se creaba con un asistente en la terminal
// (docs/mp-crear-caja.ps1); ahora se carga la direccion aca y la Edge Function
// mp-cuenta la crea con el token del club (que el panel nunca ve).
// Las cajas se crean despues, una por una, en Cajas/Barras.

// Como las escribe Mercado Pago (con tildes). Es una sugerencia: si Mercado
// Pago espera otra cosa, su error trae la lista y se elige de ahi.
const PROVINCIAS = [
  "Buenos Aires",
  "Capital Federal",
  "Catamarca",
  "Chaco",
  "Chubut",
  "Córdoba",
  "Corrientes",
  "Entre Ríos",
  "Formosa",
  "Jujuy",
  "La Pampa",
  "La Rioja",
  "Mendoza",
  "Misiones",
  "Neuquén",
  "Río Negro",
  "Salta",
  "San Juan",
  "San Luis",
  "Santa Cruz",
  "Santa Fe",
  "Santiago del Estero",
  "Tierra del Fuego",
  "Tucumán",
]

type Props = { client: SupabaseClient; clubId: string }

export function MercadoPagoLocal({ client, clubId }: Props) {
  const [estado, setEstado] = useState<"cargando" | "listo" | "error">("cargando")
  const [sucursales, setSucursales] = useState<SucursalMp[]>([])
  const [usada, setUsada] = useState<string | null>(null)
  const [errorCarga, setErrorCarga] = useState<string | null>(null)
  // Formulario abierto para corregir el local que ya existe.
  const [corrigiendo, setCorrigiendo] = useState(false)
  const [corregido, setCorregido] = useState(false)

  useEffect(() => {
    let vigente = true
    listarSucursalesMp(client, clubId)
      .then((r) => {
        if (!vigente) return
        setSucursales(r.sucursales)
        setUsada(r.usada)
        setEstado("listo")
      })
      .catch((err) => {
        if (!vigente) return
        setErrorCarga(err instanceof Error ? err.message : "No se pudo leer el local en Mercado Pago.")
        setEstado("error")
      })
    return () => {
      vigente = false
    }
  }, [client, clubId])

  const actual = sucursales.find((s) => s.id === usada) ?? null

  function reemplazar(s: SucursalMp) {
    setSucursales((prev) => [...prev.filter((x) => x.id !== s.id), s])
    setUsada(s.id)
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-3" data-testid="mp-local">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-sm font-semibold">Local en Mercado Pago</h3>
        <p className="text-sm text-muted-foreground">
          Mercado Pago pide la dirección del local una sola vez. Después, en <strong>Cajas/Barras</strong>, cada caja
          que cobre con QR se activa con un botón.
        </p>
      </div>

      {estado === "cargando" && <p className="text-sm text-muted-foreground">Buscando el local en Mercado Pago…</p>}
      {estado === "error" && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{errorCarga}</AlertDescription>
        </Alert>
      )}
      {estado === "listo" && actual && corrigiendo && (
        <div className="flex flex-col gap-2" data-testid="mp-local-corregir">
          <p className="text-sm text-muted-foreground">
            Corregí los datos de <strong>{actual.nombre}</strong>. Las cajas de Mercado Pago siguen en este local y
            cobran igual.
          </p>
          <FormularioLocal
            inicial={{ nombre: actual.nombre, ...(actual.lugar ?? {}) }}
            editar
            onCancelar={() => setCorrigiendo(false)}
            onCrear={async (local) => {
              const s = await editarSucursalMp(client, clubId, local)
              reemplazar({ ...s, id: actual.id })
              setCorrigiendo(false)
              setCorregido(true)
            }}
          />
        </div>
      )}
      {estado === "listo" && actual && !corrigiendo && (
        <div className="flex flex-col gap-1 text-sm" data-testid="mp-local-listo">
          <div className="flex flex-wrap items-center gap-2">
            <Badge>Listo</Badge>
            <span className="font-medium">{actual.nombre}</span>
          </div>
          {actual.direccion && <span className="text-muted-foreground">{actual.direccion}</span>}
          {corregido && (
            <span role="status" className="text-success">
              Datos del local corregidos en Mercado Pago.
            </span>
          )}
          <span className="text-muted-foreground">
            Siguiente paso: <strong>Cajas/Barras</strong> → en cada caja, <strong>Activar cobro con QR</strong>.
          </span>
          <Button
            type="button"
            variant="outline"
            className="mt-1 min-h-11 self-start sm:min-h-9"
            onClick={() => {
              setCorregido(false)
              setCorrigiendo(true)
            }}
          >
            Corregir datos del local
          </Button>
        </div>
      )}
      {estado === "listo" && !actual && (
        <>
          {sucursales.length > 1 && (
            <p className="text-sm text-muted-foreground">
              Tu cuenta de Mercado Pago ya tiene {sucursales.length} sucursales y ninguna es la de este club. Cargá la
              dirección para crear la del club.
            </p>
          )}
          <FormularioLocal
            onCrear={async (local) => reemplazar(await crearSucursalMp(client, clubId, local))}
          />
        </>
      )}
    </div>
  )
}

type LocalNuevo = Parameters<typeof crearSucursalMp>[2]

// editar: corrige el local que ya existe. Abre con sus datos y su ubicacion y
// NO pide la ubicacion del aparato sola (quien corrige el nombre desde su casa
// no tiene que mover el local): se toma con «Usar mi ubicación».
function FormularioLocal({
  onCrear,
  inicial,
  editar = false,
  onCancelar,
}: {
  onCrear: (local: LocalNuevo) => Promise<void>
  inicial?: Partial<LugarMp> & { nombre?: string }
  editar?: boolean
  onCancelar?: () => void
}) {
  const [nombre, setNombre] = useState(inicial?.nombre ?? "")
  const [calle, setCalle] = useState(inicial?.calle ?? "")
  const [numero, setNumero] = useState(inicial?.numero ?? "")
  const [ciudad, setCiudad] = useState(inicial?.ciudad ?? "")
  const [provincia, setProvincia] = useState(inicial?.provincia ?? "")
  const [coordenadas, setCoordenadas] = useState(
    typeof inicial?.latitud === "number" && typeof inicial?.longitud === "number"
      ? textoCoordenadas({ latitud: inicial.latitud, longitud: inicial.longitud })
      : "",
  )
  const [error, setError] = useState<string | null>(null)
  const [campoMal, setCampoMal] = useState<string | null>(null)
  const [opciones, setOpciones] = useState<{ campo: string; lista: string[] } | null>(null)
  const [buscandoUbicacion, setBuscandoUbicacion] = useState(false)
  const [enviando, setEnviando] = useState(false)

  // Estado de la ubicacion del aparato, aparte de los errores del formulario.
  const [ubicacion, setUbicacion] = useState<{ ok: boolean; texto: string } | null>(null)

  // Toma la ubicacion actual. El navegador pide el permiso la primera vez.
  function usarMiUbicacion() {
    if (!navigator.geolocation) {
      setUbicacion({ ok: false, texto: "Este navegador no puede dar la ubicación. Copiala de Google Maps." })
      return
    }
    setBuscandoUbicacion(true)
    setUbicacion({ ok: true, texto: "Pidiendo permiso para usar la ubicación de este aparato…" })
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setCoordenadas(textoCoordenadas({ latitud: p.coords.latitude, longitud: p.coords.longitude }))
        const metros = Number.isFinite(p.coords.accuracy) ? ` (precisión ±${Math.round(p.coords.accuracy)} m)` : ""
        setUbicacion({ ok: true, texto: `Ubicación actual tomada${metros}. Hacelo estando en el local.` })
        if (campoMal === "ubicacion") setCampoMal(null)
        setBuscandoUbicacion(false)
      },
      (err) => {
        setUbicacion({
          ok: false,
          texto: err.code === 1
            ? "No diste permiso para usar la ubicación. Habilitalo en el candado de la barra de direcciones y tocá «Usar mi ubicación», o pegá las coordenadas de Google Maps."
            : "No se pudo tomar la ubicación (sin señal o tardó demasiado). Tocá «Usar mi ubicación» otra vez o pegá las coordenadas de Google Maps.",
        })
        setBuscandoUbicacion(false)
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    )
  }

  // Al abrir el formulario para crear se pide la ubicacion actual sin esperar
  // un toque. Al corregir, no.
  useEffect(() => {
    if (!editar) usarMiUbicacion()
  }, [])

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    setCampoMal(null)
    const faltan: [string, string][] = [
      ["nombre", nombre],
      ["calle", calle],
      ["numero", numero],
      ["ciudad", ciudad],
      ["provincia", provincia],
    ]
    const vacio = faltan.find(([, v]) => !v.trim())
    if (vacio) {
      setCampoMal(vacio[0])
      setError("Completá todos los datos del local.")
      return
    }
    const c = leerCoordenadas(coordenadas)
    if (!c) {
      setCampoMal("ubicacion")
      setError("Falta la ubicación: tocá «Usar mi ubicación» estando en el local, o pegá las coordenadas de Google Maps.")
      return
    }
    if (!enArgentina(c)) {
      setCampoMal("ubicacion")
      setError("Esa ubicación no está en Argentina. Revisá que la latitud vaya primero y con el signo menos.")
      return
    }
    setEnviando(true)
    try {
      await onCrear({
        nombre: nombre.trim(),
        calle: calle.trim(),
        numero: numero.trim(),
        ciudad: ciudad.trim(),
        provincia: provincia.trim(),
        ...c,
      })
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : editar
            ? "No se pudo corregir el local en Mercado Pago."
            : "No se pudo crear el local en Mercado Pago.",
      )
      if (err instanceof ErrorMp) {
        setCampoMal(err.campo)
        setOpciones(err.campo && err.opciones.length ? { campo: err.campo, lista: err.opciones } : null)
      }
    } finally {
      setEnviando(false)
    }
  }

  const campo = (id: string, etiqueta: string, valor: string, cambiar: (v: string) => void, extra?: object) => (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`mp-local-${id}`} className="text-sm font-medium">
        {etiqueta}
      </label>
      <Input
        id={`mp-local-${id}`}
        value={valor}
        aria-invalid={campoMal === id}
        className="h-11 sm:h-9"
        onChange={(e) => {
          cambiar(e.target.value)
          if (campoMal === id) setCampoMal(null)
        }}
        {...extra}
      />
    </div>
  )

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {campo("nombre", "Nombre del local", nombre, setNombre, { placeholder: "Como lo ve el cliente al pagar" })}
        <div className="grid grid-cols-[1fr_6rem] gap-2">
          {campo("calle", "Calle", calle, setCalle)}
          {campo("numero", "Número", numero, setNumero)}
        </div>
        {campo("ciudad", "Ciudad", ciudad, setCiudad, { placeholder: "Con tildes, por ejemplo Iguazú" })}
        {campo("provincia", "Provincia", provincia, setProvincia, { list: "mp-provincias" })}
        <datalist id="mp-provincias">
          {PROVINCIAS.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </div>

      {opciones && (
        <div className="flex min-w-0 flex-col gap-1" data-testid="mp-opciones">
          <label htmlFor="mp-local-opciones" className="text-sm font-medium">
            Mercado Pago acepta estas opciones: elegí la que corresponde
          </label>
          <select
            id="mp-local-opciones"
            className="h-11 rounded-md border border-input bg-background px-2 text-sm sm:h-9"
            defaultValue=""
            onChange={(e) => {
              if (!e.target.value) return
              if (opciones.campo === "provincia") setProvincia(e.target.value)
              else setCiudad(e.target.value)
              setCampoMal(null)
              setError(null)
            }}
          >
            <option value="">Elegí una…</option>
            {opciones.lista.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">
            Si tu localidad no figura, elegí el departamento o la ciudad más cercana. La ubicación del mapa sigue siendo
            la del local.
          </p>
        </div>
      )}

      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor="mp-local-ubicacion" className="text-sm font-medium">
          Ubicación en el mapa
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="mp-local-ubicacion"
            value={coordenadas}
            placeholder="-26.021917, -54.606702"
            aria-invalid={campoMal === "ubicacion"}
            className="h-11 min-w-0 flex-1 sm:h-9"
            onChange={(e) => {
              setCoordenadas(e.target.value)
              if (campoMal === "ubicacion") setCampoMal(null)
            }}
          />
          <Button
            type="button"
            variant="outline"
            className="min-h-11 sm:min-h-9"
            disabled={buscandoUbicacion}
            onClick={usarMiUbicacion}
          >
            <LocateFixed />
            {buscandoUbicacion ? "Buscando…" : "Usar mi ubicación"}
          </Button>
        </div>
        {ubicacion && (
          <p
            role="status"
            data-testid="mp-ubicacion-estado"
            className={ubicacion.ok ? "text-xs text-success" : "text-xs text-destructive"}
          >
            {ubicacion.texto}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {editar
            ? "Para poner la ubicación correcta, tocá «Usar mi ubicación» estando en el club."
            : "Se usa la ubicación actual de este aparato: cargá el local estando en el club."} Si no, en Google Maps mantené apretado (o clic derecho) sobre
          el local, tocá los números que aparecen para copiarlos y pegalos acá.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-11 sm:min-h-9" disabled={enviando}>
          {editar
            ? enviando ? "Guardando…" : "Guardar los cambios en Mercado Pago"
            : enviando ? "Creando…" : "Crear el local en Mercado Pago"}
        </Button>
        {onCancelar && (
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={enviando} onClick={onCancelar}>
            Cancelar
          </Button>
        )}
      </div>
      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </form>
  )
}
