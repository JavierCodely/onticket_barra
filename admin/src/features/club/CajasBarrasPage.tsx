import { useCallback, useEffect, useState, type FormEvent } from "react"
import type { SupabaseClient } from "@supabase/supabase-js"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Pencil } from "lucide-react"
import { Campo } from "@/features/clubs/ClubsPage"
import {
  crearBarra,
  crearCaja,
  crearCajaMp,
  guardarCajaMp,
  listarCajas,
  verificarCajaMp,
  listarUbicaciones,
  renombrarCaja,
  renombrarUbicacion,
  type Caja,
  type Ubicacion,
} from "@/lib/datos"

type Props = {
  client: SupabaseClient
  clubId: string
}

export function CajasBarrasPage({ client, clubId }: Props) {
  const [ubicaciones, setUbicaciones] = useState<Ubicacion[]>([])
  const [cajas, setCajas] = useState<Caja[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    setCargando(true)
    setError(null)
    try {
      const [u, c] = await Promise.all([listarUbicaciones(client, clubId), listarCajas(client, clubId)])
      setUbicaciones(u)
      setCajas(c)
    } catch {
      setError("No se pudieron cargar las cajas y barras.")
    } finally {
      setCargando(false)
    }
  }, [client, clubId])

  useEffect(() => {
    void cargar()
  }, [cargar])

  const barras = ubicaciones.filter((u) => u.kind === "bar")
  const nombreUbicacion = (id: string) => ubicaciones.find((u) => u.id === id)?.name ?? "—"

  return (
    <div className="flex w-full max-w-4xl flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Cajas y barras</h1>
        <p className="text-sm text-muted-foreground">Cada caja vende desde una ubicación de stock. Cada barra tiene su propio stock.</p>
      </div>

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {cargando ? (
        <p className="text-sm text-muted-foreground">Cargando...</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Barras</CardTitle>
              <CardDescription>Cada barra tiene su propio stock (una heladera por barra).</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {barras.length === 0 ? (
                <p className="text-sm text-muted-foreground">Todavía no hay barras.</p>
              ) : (
                <ul aria-label="Barras" className="flex flex-col divide-y divide-border rounded-md border border-border">
                  {barras.map((b) => (
                    <li key={b.id} className="p-3 text-sm">
                      <NombreEditable
                        nombre={b.name}
                        entidad="barra"
                        onGuardar={async (nombre) => {
                          const nueva = await renombrarUbicacion(client, b.id, nombre)
                          setUbicaciones((prev) => prev.map((x) => (x.id === b.id ? nueva : x)))
                        }}
                      />
                    </li>
                  ))}
                </ul>
              )}
              <NuevaBarraForm
                onCrear={async (nombre) => {
                  const barra = await crearBarra(client, clubId, nombre)
                  setUbicaciones((prev) => [...prev, barra])
                }}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Cajas</CardTitle>
              <CardDescription>Cada caja vende desde el stock de una barra.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {cajas.length === 0 ? (
                <p className="text-sm text-muted-foreground">Todavía no hay cajas.</p>
              ) : (
                <ul aria-label="Cajas" className="flex flex-col divide-y divide-border rounded-md border border-border">
                  {cajas.map((c) => (
                    <li key={c.id} className="flex flex-col gap-2 p-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <NombreEditable
                          nombre={c.name}
                          entidad="caja"
                          onGuardar={async (nombre) => {
                            const nueva = await renombrarCaja(client, c.id, nombre)
                            setCajas((prev) => prev.map((x) => (x.id === c.id ? nueva : x)))
                          }}
                        />
                        <span className="text-muted-foreground">
                          Vende desde: {nombreUbicacion(c.inventory_location_id)}
                        </span>
                      </div>
                      <CajaMercadoPago
                        caja={c}
                        onGuardar={async (valor) => {
                          const nueva = await guardarCajaMp(client, c.id, valor)
                          setCajas((prev) => prev.map((x) => (x.id === c.id ? nueva : x)))
                        }}
                        onVerificar={(valor) => verificarCajaMp(client, clubId, valor)}
                        onActivar={async () => {
                          // Crea (o encuentra) la caja en Mercado Pago y guarda su
                          // codigo como si se hubiera escrito a mano.
                          const codigo = await crearCajaMp(client, clubId, c.id)
                          const nueva = await guardarCajaMp(client, c.id, codigo)
                          setCajas((prev) => prev.map((x) => (x.id === c.id ? nueva : x)))
                          return codigo
                        }}
                      />
                    </li>
                  ))}
                </ul>
              )}
              {barras.length === 0 ? (
                <p className="text-sm text-muted-foreground">Creá una barra antes de crear una caja.</p>
              ) : (
                <NuevaCajaForm
                  barras={barras}
                  onCrear={async (nombre, ubicacionId) => {
                    const caja = await crearCaja(client, clubId, nombre, ubicacionId)
                    setCajas((prev) => [...prev, caja])
                  }}
                />
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  )
}

function mensajeDeError(err: unknown, entidad: string): string {
  const mensaje = err instanceof Error ? err.message : ""
  return mensaje.includes("_club_name")
    ? `Ya hay una ${entidad} con ese nombre en este club.`
    : `No se pudo crear la ${entidad}. Intentá de nuevo.`
}

// Nombre con boton Editar: se cambia en el lugar (Guardar / Cancelar).
function NombreEditable({
  nombre,
  entidad,
  onGuardar,
}: {
  nombre: string
  entidad: "caja" | "barra"
  onGuardar: (nombre: string) => Promise<void>
}) {
  const [editando, setEditando] = useState(false)
  const [texto, setTexto] = useState(nombre)
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  if (!editando) {
    return (
      <span className="flex min-w-0 items-center gap-1">
        <span className="truncate">{nombre}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Editar nombre de ${nombre}`}
          onClick={() => {
            setTexto(nombre)
            setError(null)
            setEditando(true)
          }}
          className="size-11 shrink-0 sm:size-8"
        >
          <Pencil />
        </Button>
      </span>
    )
  }

  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const limpio = texto.trim()
    if (!limpio) {
      setError("Ingresá el nombre.")
      return
    }
    if (limpio === nombre) {
      setEditando(false)
      return
    }
    setError(null)
    setGuardando(true)
    try {
      await onGuardar(limpio)
      setEditando(false)
    } catch (err) {
      const mensaje = err instanceof Error ? err.message : ""
      setError(
        mensaje.includes("_club_name")
          ? `Ya hay una ${entidad} con ese nombre en este club.`
          : "No se pudo guardar el nombre. Intentá de nuevo.",
      )
    } finally {
      setGuardando(false)
    }
  }

  const id = `nombre-${entidad}-${nombre}`
  return (
    <form onSubmit={guardar} noValidate className="flex w-full min-w-0 flex-col gap-1 sm:w-auto sm:flex-1">
      <div className="flex flex-wrap gap-2">
        <Input
          id={id}
          aria-label={`Nombre de ${nombre}`}
          value={texto}
          maxLength={80}
          autoFocus
          aria-invalid={Boolean(error)}
          onChange={(e) => setTexto(e.target.value)}
          className="h-11 min-w-0 flex-1 sm:h-9"
        />
        <Button type="submit" disabled={guardando} aria-label="Guardar nombre" className="min-h-11 sm:min-h-9">
          {guardando ? "Guardando..." : "Guardar"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={guardando}
          onClick={() => setEditando(false)}
          className="min-h-11 sm:min-h-9"
        >
          Cancelar
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </form>
  )
}

function NuevaBarraForm({ onCrear }: { onCrear: (nombre: string) => Promise<void> }) {
  const [nombre, setNombre] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!nombre.trim()) {
      setError("Ingresá el nombre de la barra.")
      return
    }
    setError(null)
    setGuardando(true)
    try {
      await onCrear(nombre.trim())
      setNombre("")
    } catch (err) {
      setError(mensajeDeError(err, "barra"))
    } finally {
      setGuardando(false)
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <Campo id="barra-nombre" etiqueta="Nueva barra" error={error ?? undefined}>
        <Input
          id="barra-nombre"
          placeholder="Ej: Barra principal"
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
        />
      </Campo>
      <Button type="submit" disabled={guardando} className="sm:self-end">
        {guardando ? "Guardando..." : "Agregar barra"}
      </Button>
    </form>
  )
}

type NuevaCajaProps = {
  barras: Ubicacion[]
  onCrear: (nombre: string, ubicacionId: string) => Promise<void>
}

function NuevaCajaForm({ barras, onCrear }: NuevaCajaProps) {
  const [nombre, setNombre] = useState("")
  const [ubicacionId, setUbicacionId] = useState(barras[0]?.id ?? "")
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!nombre.trim()) {
      setError("Ingresá el nombre de la caja.")
      return
    }
    if (!ubicacionId) {
      setError("Elegí la barra desde la que vende.")
      return
    }
    setError(null)
    setGuardando(true)
    try {
      await onCrear(nombre.trim(), ubicacionId)
      setNombre("")
    } catch (err) {
      setError(mensajeDeError(err, "caja"))
    } finally {
      setGuardando(false)
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <Campo id="caja-nombre" etiqueta="Nueva caja" error={error ?? undefined}>
        <Input
          id="caja-nombre"
          placeholder="Ej: Caja 1"
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
        />
      </Campo>
      <Campo id="caja-barra" etiqueta="Vende desde">
        <select
          id="caja-barra"
          value={ubicacionId}
          onChange={(e) => setUbicacionId(e.target.value)}
          className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9"
        >
          {barras.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </Campo>
      <Button type="submit" disabled={guardando} className="sm:self-end">
        {guardando ? "Guardando..." : "Agregar caja"}
      </Button>
    </form>
  )
}

// Caja (POS) de Mercado Pago de la Caja online (archivo 29): el external_id
// de la caja en Mercado Pago. Vacio = esta caja no cobra con QR.
// "Activar cobro con QR" la crea desde el panel (mp-cuenta, crear_caja) en el
// local cargado en Configuracion; el codigo se puede seguir escribiendo a mano
// (una caja creada con el asistente viejo).
function CajaMercadoPago({
  caja,
  onGuardar,
  onVerificar,
  onActivar,
}: {
  caja: Caja
  onGuardar: (valor: string | null) => Promise<void>
  onVerificar: (valor: string) => Promise<boolean>
  onActivar: () => Promise<string>
}) {
  const actual = caja.mp_external_pos_id ?? ""
  const [texto, setTexto] = useState(actual)
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const id = `mp-pos-${caja.id}`
  const valido = texto === "" || /^[A-Za-z0-9]{1,40}$/.test(texto)

  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!valido) {
      setMensaje({ ok: false, texto: "De 1 a 40 letras o números, sin espacios." })
      return
    }
    setOcupado(true)
    setMensaje(null)
    try {
      await onGuardar(texto === "" ? null : texto)
      setMensaje({ ok: true, texto: texto === "" ? "Sin caja de Mercado Pago." : "Guardado." })
    } catch (err) {
      const codigo = (err as { code?: string }).code
      setMensaje({
        ok: false,
        texto: codigo === "23505" ? "Otra caja del club ya usa ese código." : "No se pudo guardar.",
      })
    } finally {
      setOcupado(false)
    }
  }

  async function activar() {
    setOcupado(true)
    setMensaje(null)
    try {
      const codigo = await onActivar()
      setTexto(codigo)
      setMensaje({ ok: true, texto: "Listo: esta caja ya cobra con QR de Mercado Pago." })
    } catch (err) {
      setMensaje({ ok: false, texto: err instanceof Error ? err.message : "No se pudo crear la caja en Mercado Pago." })
    } finally {
      setOcupado(false)
    }
  }

  async function verificar() {
    setOcupado(true)
    setMensaje(null)
    try {
      const existe = await onVerificar(texto)
      setMensaje(
        existe
          ? { ok: true, texto: "La caja existe en la cuenta de Mercado Pago." }
          : { ok: false, texto: "Esa caja no existe en la cuenta de Mercado Pago conectada." },
      )
    } catch (err) {
      setMensaje({ ok: false, texto: err instanceof Error ? err.message : "No se pudo verificar." })
    } finally {
      setOcupado(false)
    }
  }

  return (
    <form onSubmit={guardar} noValidate className="flex flex-col gap-1">
      {actual === "" && (
        <Button
          type="button"
          disabled={ocupado}
          onClick={() => void activar()}
          className="min-h-11 self-start sm:min-h-9"
        >
          {ocupado ? "Creando en Mercado Pago…" : "Activar cobro con QR"}
        </Button>
      )}
      <label htmlFor={id} className="text-xs text-muted-foreground">
        Caja de Mercado Pago (Caja online)
      </label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={id}
          value={texto}
          placeholder="Sin Mercado Pago"
          aria-invalid={!valido}
          onChange={(e) => {
            setTexto(e.target.value.trim())
            setMensaje(null)
          }}
          className="h-11 min-w-0 flex-1 sm:h-9"
        />
        <Button type="submit" variant="outline" disabled={ocupado || texto === actual} className="min-h-11 sm:min-h-9">
          Guardar
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={ocupado || texto === "" || !valido}
          onClick={() => void verificar()}
          className="min-h-11 sm:min-h-9"
        >
          Verificar
        </Button>
      </div>
      {mensaje && (
        <p role="status" className={mensaje.ok ? "text-xs text-success" : "text-xs text-destructive"}>
          {mensaje.texto}
        </p>
      )}
    </form>
  )
}
