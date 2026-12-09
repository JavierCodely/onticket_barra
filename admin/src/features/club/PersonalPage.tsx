import { useCallback, useEffect, useState, type FormEvent } from "react"
import type { SupabaseClient } from "@supabase/supabase-js"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { KeyRound, LockKeyhole, Pencil } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Campo } from "@/features/clubs/ClubsPage"
import { Selector } from "@/features/club/Selector"
import {
  asignarPersonal,
  cambiarPassword,
  cambiarPin,
  crearPersonal,
  editarPersonal,
  ErrorDeAlta,
  LARGO_MINIMO_PASSWORD,
  listarAsignaciones,
  listarBloqueados,
  listarCajas,
  listarPersonal,
  listarUbicaciones,
  quitarAsignacion,
  type Asignacion,
  type Caja,
  type CambiosPersonal,
  type Persona,
  type Ubicacion,
} from "@/lib/datos"
import { DESCRIPCION_ROLES, destinoDeRol, esRolPosnet, etiquetaRol, ETIQUETA_ROL, rolFijo, ROLES_POSNET } from "@/lib/roles"
import {
  esPinTrivial,
  limpiarPin,
  MENSAJE_PIN,
  MENSAJE_PIN_TRIVIAL,
  REGEX_PIN,
  validarPersonal,
  type ErroresPersonal,
  type RolPersonal,
  limpiarUsuario,
} from "@/lib/validaciones"

type Props = {
  client: SupabaseClient
  clubId: string
}

// Roles del posnet que se pueden elegir (alta y edicion).
const OPCIONES_POSNET = ROLES_POSNET.map((r) => ({
  value: r,
  label: ETIQUETA_ROL[r],
}))

type Estado = "activo" | "bloqueado" | "inactivo"

function estadoDe(p: Persona, bloqueados: Set<string>): Estado {
  if (!p.active) return "inactivo"
  return bloqueados.has(p.id) ? "bloqueado" : "activo"
}

const ETIQUETA_ESTADO: Record<Estado, { texto: string; variante: "default" | "secondary" | "destructive" }> = {
  activo: { texto: "Activo", variante: "default" },
  bloqueado: { texto: "Bloqueado por intentos", variante: "destructive" },
  inactivo: { texto: "Inactivo", variante: "secondary" },
}

// Solo el personal del club seleccionado: la consulta filtra por club_id
// y, ademas, RLS solo devuelve filas de los clubs que gestiona quien entra.
export function PersonalPage({ client, clubId }: Props) {
  const [personal, setPersonal] = useState<Persona[]>([])
  const [bloqueados, setBloqueados] = useState<Set<string>>(new Set())
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [mostrarForm, setMostrarForm] = useState(false)
  const [cajas, setCajas] = useState<Caja[]>([])
  const [barras, setBarras] = useState<Ubicacion[]>([])
  const [asignaciones, setAsignaciones] = useState<Asignacion[]>([])
  const [editando, setEditando] = useState<Persona | null>(null)
  const [cambiandoPin, setCambiandoPin] = useState<Persona | null>(null)
  const [cambiandoPassword, setCambiandoPassword] = useState<Persona | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    setCargando(true)
    setError(null)
    try {
      const [filas, ids, c, u, a] = await Promise.all([
        listarPersonal(client, clubId),
        listarBloqueados(client, clubId),
        listarCajas(client, clubId),
        listarUbicaciones(client, clubId),
        listarAsignaciones(client, clubId),
      ])
      setPersonal(filas)
      setBloqueados(ids)
      setCajas(c)
      setBarras(u.filter((x) => x.kind === "bar"))
      setAsignaciones(a)
    } catch {
      setError("No se pudo cargar el personal.")
    } finally {
      setCargando(false)
    }
  }, [client, clubId])

  useEffect(() => {
    void cargar()
  }, [cargar])

  const asignacionDe = (userId: string) => asignaciones.find((a) => a.user_id === userId) ?? null
  function destinoDe(a: Asignacion | null): string | null {
    if (!a) return null
    if (a.cash_register_id) return cajas.find((c) => c.id === a.cash_register_id)?.name ?? "Caja"
    return barras.find((b) => b.id === a.location_id)?.name ?? "Barra"
  }

  return (
    <div className="flex w-full max-w-4xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Personal</h1>
          <p className="text-sm text-muted-foreground">Cajeros, Caja RRPP, barra y encargados de este club.</p>
        </div>
        {!mostrarForm && <Button onClick={() => setMostrarForm(true)}>Nuevo personal</Button>}
      </div>

      {mostrarForm && (
        <NuevoPersonalForm
          client={client}
          clubId={clubId}
          onCancelar={() => setMostrarForm(false)}
          onCreado={(p) => {
            setMostrarForm(false)
            setPersonal((prev) => [...prev, p].sort((a, b) => a.full_name.localeCompare(b.full_name)))
          }}
        />
      )}

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {aviso && (
        <Alert role="status">
          <AlertDescription>{aviso}</AlertDescription>
        </Alert>
      )}

      {cargando ? (
        <p className="text-sm text-muted-foreground">Cargando personal...</p>
      ) : personal.length === 0 && !error ? (
        <p className="text-sm text-muted-foreground">Este club todavía no tiene personal.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-xs">
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="p-3 font-medium">Nombre</th>
                <th className="p-3 font-medium">Rol</th>
                <th className="p-3 font-medium">Usuario</th>
                <th className="p-3 font-medium">Asignado a</th>
                <th className="p-3 font-medium">Estado</th>
                <th className="p-3 text-right font-medium">
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {personal.map((p) => {
                const estado = ETIQUETA_ESTADO[estadoDe(p, bloqueados)]
                return (
                  <tr key={p.id} className="border-t border-border transition-colors hover:bg-muted/30">
                    <td className="p-3 font-medium">{p.full_name}</td>
                    <td className="p-3">{etiquetaRol(p.role)}</td>
                    <td className="p-3 text-muted-foreground">{p.username ?? p.email ?? "—"}</td>
                    <td
                      className="p-3"
                      aria-label={`${p.full_name} asignado a: ${destinoDe(asignacionDe(p.id)) ?? "nada"}`}
                    >
                      {destinoDeRol(p.role) === null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : destinoDe(asignacionDe(p.id)) ? (
                        <Badge variant="outline">{destinoDe(asignacionDe(p.id))}</Badge>
                      ) : (
                        <span className="text-muted-foreground">Sin asignar</span>
                      )}
                    </td>
                    <td className="p-3">
                      <Badge variant={estado.variante}>{estado.texto}</Badge>
                    </td>
                    <td className="p-2 text-right whitespace-nowrap">
                      {!esRolPosnet(p.role) && p.email && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-11 md:size-8"
                          aria-label={`Cambiar contraseña de ${p.full_name}`}
                          title="Cambiar contraseña"
                          onClick={() => {
                            setAviso(null)
                            setCambiandoPassword(p)
                          }}
                        >
                          <LockKeyhole aria-hidden />
                        </Button>
                      )}
                      {esRolPosnet(p.role) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-11 md:size-8"
                          aria-label={`Cambiar PIN de ${p.full_name}`}
                          title="Cambiar PIN"
                          onClick={() => {
                            setAviso(null)
                            setCambiandoPin(p)
                          }}
                        >
                          <KeyRound aria-hidden />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-11 md:size-8"
                        aria-label={`Editar ${p.full_name}`}
                        title="Editar"
                        onClick={() => setEditando(p)}
                      >
                        <Pencil aria-hidden />
                      </Button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={cambiandoPassword !== null} onOpenChange={(v) => !v && setCambiandoPassword(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Cambiar contraseña</DialogTitle>
            <DialogDescription>
              {cambiandoPassword
                ? `${cambiandoPassword.full_name} entra con ${cambiandoPassword.email ?? ""}. La contraseña actual no se puede ver: se reemplaza por una nueva y se cierran sus sesiones abiertas.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {cambiandoPassword && (
            <CambiarPasswordForm
              key={cambiandoPassword.id}
              client={client}
              clubId={clubId}
              persona={cambiandoPassword}
              onCancelar={() => setCambiandoPassword(null)}
              onCambiado={() => {
                const nombre = cambiandoPassword.full_name
                setCambiandoPassword(null)
                setAviso(`Contraseña de ${nombre} cambiada. Tiene que volver a entrar con la nueva.`)
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={cambiandoPin !== null} onOpenChange={(v) => !v && setCambiandoPin(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Cambiar PIN</DialogTitle>
            <DialogDescription>
              {cambiandoPin
                ? `${cambiandoPin.full_name} entra como "${cambiandoPin.username ?? ""}". El PIN actual no se puede ver: se reemplaza por uno nuevo.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {cambiandoPin && (
            <CambiarPinForm
              key={cambiandoPin.id}
              client={client}
              clubId={clubId}
              persona={cambiandoPin}
              onCancelar={() => setCambiandoPin(null)}
              onCambiado={(desbloqueado) => {
                const nombre = cambiandoPin.full_name
                if (desbloqueado) {
                  setBloqueados((prev) => {
                    const otro = new Set(prev)
                    otro.delete(cambiandoPin.id)
                    return otro
                  })
                }
                setCambiandoPin(null)
                setAviso(
                  `PIN de ${nombre} cambiado${desbloqueado ? " y bloqueo levantado" : ""}. ` +
                    "Un posnet sin conexión acepta el PIN anterior hasta que sincronice.",
                )
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={editando !== null} onOpenChange={(v) => !v && setEditando(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Editar personal</DialogTitle>
            <DialogDescription>
              {editando?.role === "club_admin"
                ? "Entra al panel web con su email."
                : editando?.role === "cashier_online_rrpp"
                  ? "Entra en modo Caja online con su email y contraseña. Cobra con QR de Mercado Pago (con los impuestos del club) y puede dar free o descuentos con motivo."
                  : editando?.role === "cashier_online"
                    ? "Entra en modo Caja online con su email y contraseña. Cobra con QR de Mercado Pago en la caja asignada."
                    : editando?.role === "cashier_mobile"
                      ? "Entra en modo Caja online con su email y contraseña. Vende mesas y cobra pedidos en la caja asignada."
                      : editando?.role === "orders"
                        ? "Entra en modo Caja online con su email y contraseña. Entrega los pedidos de las mesas en la barra asignada."
                        : `Entra al posnet como "${editando?.username ?? ""}". El usuario no cambia; el PIN se cambia aparte.`}
            </DialogDescription>
          </DialogHeader>
          {editando && (
            <EditarPersonalForm
              key={editando.id}
              client={client}
              clubId={clubId}
              persona={editando}
              asignacion={asignacionDe(editando.id)}
              cajas={cajas}
              barras={barras}
              onCancelar={() => setEditando(null)}
              onGuardado={(persona, asignacion, cerrar) => {
                setPersonal((prev) =>
                  prev
                    .map((x) => (x.id === persona.id ? persona : x))
                    .sort((a, b) => a.full_name.localeCompare(b.full_name)),
                )
                setAsignaciones((prev) => [
                  ...prev.filter((a) => a.user_id !== persona.id),
                  ...(asignacion ? [asignacion] : []),
                ])
                // Guardado a medias: el dialogo sigue abierto con el error y
                // con la persona ya actualizada, para reintentar la asignacion.
                setEditando(cerrar ? null : persona)
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <ExplicacionRoles />
    </div>
  )
}

// Al pie de Personal: que hace cada rol, como entra y que necesita asignado.
function ExplicacionRoles() {
  return (
    <Card data-testid="explicacion-roles">
      <CardHeader>
        <CardTitle>Qué hace cada rol</CardTitle>
        <CardDescription>Cada persona tiene un solo rol y pertenece solo a este club.</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-3 sm:grid-cols-2">
          {DESCRIPCION_ROLES.map((d) => (
            <div key={d.rol} className="flex min-w-0 flex-col gap-1 rounded-lg border border-border p-3 text-sm">
              <dt className="font-semibold">{ETIQUETA_ROL[d.rol]}</dt>
              <dd className="text-muted-foreground">{d.que}</dd>
              <dd>
                <span className="font-medium">Entra: </span>
                <span className="text-muted-foreground">{d.entra}</span>
              </dd>
              <dd>
                <span className="font-medium">Necesita: </span>
                <span className="text-muted-foreground">{d.necesita}</span>
              </dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  )
}

type FormProps = {
  client: SupabaseClient
  clubId: string
  onCancelar: () => void
  onCreado: (persona: Persona) => void
}

function NuevoPersonalForm({ client, clubId, onCancelar, onCreado }: FormProps) {
  const [fullName, setFullName] = useState("")
  const [role, setRole] = useState<RolPersonal>("cashier")
  const [username, setUsername] = useState("")
  const [pin, setPin] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [errores, setErrores] = useState<ErroresPersonal>({})
  const [errorGeneral, setErrorGeneral] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)
  const esPosnet = esRolPosnet(role)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setErrorGeneral(null)
    const resultado = validarPersonal({
      fullName,
      role,
      username,
      pin,
      email,
      password,
    })
    if (!resultado.ok) {
      setErrores(resultado.errores)
      return
    }
    setErrores({})
    setGuardando(true)
    try {
      onCreado(await crearPersonal(client, clubId, resultado.valor))
    } catch (err) {
      if (err instanceof ErrorDeAlta) {
        setErrorGeneral(err.message)
        setErrores({
          username: err.errores.username,
          pin: err.errores.pin,
          email: err.errores.email,
          password: err.errores.password,
          fullName: err.errores.full_name,
        })
      } else {
        setErrorGeneral("No se pudo crear el usuario. Intentá de nuevo.")
      }
    } finally {
      // El PIN y la contrasena no quedan en pantalla despues de enviarlos.
      setPin("")
      setPassword("")
      setGuardando(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Nuevo personal</CardTitle>
        <CardDescription>
          {esPosnet
            ? "Entra al posnet con su usuario y PIN. El PIN se guarda cifrado: no se puede volver a ver."
            : role === "cashier_online_rrpp"
              ? "Entra en modo Caja online con su email y contraseña, cobra con QR de Mercado Pago (con los impuestos del club) y puede dar free o descuentos con motivo. Nunca ve el panel. Asignale una caja después de crearla."
              : role === "cashier_online"
                ? "Entra en modo Caja online con su email y contraseña y cobra con QR de Mercado Pago. Nunca ve el panel. Asignale una caja después de crearla."
                : role === "cashier_mobile"
                  ? "Entra en modo Caja online con su email y contraseña: vende las mesas del plano y les cobra pedidos con el inicio de consumición. Nunca ve el panel. Asignale una caja después de crearlo (por ejemplo, Caja Mesas)."
                  : role === "orders"
                    ? "Entra en modo Caja online con su email y contraseña y entrega en la barra los pedidos de las mesas. Nunca ve el panel. Asignale una barra después de crearlo."
                    : "Entra al panel web con su email y contraseña, y gestiona solo este club."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo id="pers-nombre" etiqueta="Nombre" error={errores.fullName}>
              <Input id="pers-nombre" value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </Campo>
            <Campo id="pers-rol" etiqueta="Rol">
              <Selector
                id="pers-rol"
                value={role}
                onChange={(v) => setRole(v as RolPersonal)}
                opciones={[
                  ...OPCIONES_POSNET,
                  {
                    value: "cashier_online",
                    label: ETIQUETA_ROL.cashier_online,
                  },
                  {
                    value: "cashier_online_rrpp",
                    label: ETIQUETA_ROL.cashier_online_rrpp,
                  },
                  { value: "cashier_mobile", label: ETIQUETA_ROL.cashier_mobile },
                  { value: "orders", label: ETIQUETA_ROL.orders },
                  { value: "club_admin", label: ETIQUETA_ROL.club_admin },
                ]}
              />
            </Campo>
            {esPosnet ? (
              <>
                <Campo id="pers-usuario" etiqueta="Usuario" error={errores.username}>
                  <Input
                    id="pers-usuario"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    maxLength={32}
                    placeholder="Ej: aguscajarrpp321"
                    value={username}
                    onChange={(e) => setUsername(limpiarUsuario(e.target.value))}
                  />
                </Campo>
                <Campo id="pers-pin" etiqueta="PIN (6 a 12 letras o números)" error={errores.pin}>
                  <Input
                    id="pers-pin"
                    type="password"
                    autoComplete="new-password"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={12}
                    value={pin}
                    onChange={(e) => setPin(limpiarPin(e.target.value))}
                  />
                </Campo>
              </>
            ) : (
              <>
                <Campo id="pers-email" etiqueta="Email" error={errores.email}>
                  <Input
                    id="pers-email"
                    type="email"
                    autoComplete="off"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </Campo>
                <Campo id="pers-password" etiqueta="Contraseña inicial" error={errores.password}>
                  <Input
                    id="pers-password"
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </Campo>
              </>
            )}
          </div>
          {errorGeneral && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{errorGeneral}</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={onCancelar}>
              Cancelar
            </Button>
            <Button type="submit" disabled={guardando}>
              {guardando ? "Creando..." : "Crear"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------------
// Editar: nombre, rol (cajero, Caja RRPP o barra), activo y caja o barra
// asignada. Cajero y Caja RRPP trabajan en una caja: pasar de uno al otro
// conserva la caja (la base no la borra, archivo 24).
// Los datos de la persona van por Edge Function (admin-update-user); la
// asignacion, directo a staff_assignments (RLS). Si cambia el rol, la base
// quita sola la asignacion vieja si cambia de caja a barra o al reves.
// ---------------------------------------------------------------------
type EditarProps = {
  client: SupabaseClient
  clubId: string
  persona: Persona
  asignacion: Asignacion | null
  cajas: Caja[]
  barras: Ubicacion[]
  onCancelar: () => void
  onGuardado: (persona: Persona, asignacion: Asignacion | null, cerrar: boolean) => void
}

function EditarPersonalForm({
  client,
  clubId,
  persona,
  asignacion,
  cajas,
  barras,
  onCancelar,
  onGuardado,
}: EditarProps) {
  const esEncargado = persona.role === "club_admin"
  const [fullName, setFullName] = useState(persona.full_name)
  const [role, setRole] = useState(persona.role)
  const [activo, setActivo] = useState(persona.active)
  const destinoOriginal = asignacion?.cash_register_id ?? asignacion?.location_id ?? ""
  const [destino, setDestino] = useState(destinoOriginal)
  const deCaja = destinoDeRol(role) === "caja"
  const [error, setError] = useState<string | null>(null)
  const [errorNombre, setErrorNombre] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  // Opciones segun el rol elegido: cajas activas o barras activas. Si la
  // actual quedo inactiva, se muestra igual para poder verla o quitarla.
  const tipo = destinoDeRol(role)
  const lista = tipo === "caja" ? cajas : tipo === "barra" ? barras : []
  const opciones = lista
    .filter((x) => x.active || x.id === destino)
    .map((x) => ({
      value: x.id,
      label: x.active ? x.name : `${x.name} (inactiva)`,
    }))

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const nombre = fullName.trim()
    if (!nombre) {
      setErrorNombre("Ingresá el nombre.")
      return
    }
    setErrorNombre(null)
    setError(null)
    setGuardando(true)

    const cambios: CambiosPersonal = {}
    if (nombre !== persona.full_name) cambios.full_name = nombre
    if (!esEncargado && role !== persona.role && esRolPosnet(role)) cambios.role = role
    if (activo !== persona.active) cambios.active = activo

    let actual = persona
    try {
      if (Object.keys(cambios).length > 0) actual = await editarPersonal(client, clubId, persona.id, cambios)
    } catch (err) {
      setError(err instanceof ErrorDeAlta ? err.message : "No se pudo guardar el cambio.")
      setGuardando(false)
      return
    }

    // Si el rol paso de caja a barra (o al reves), la base ya borro la
    // asignacion vieja; entre cajero y Caja RRPP la conserva.
    let vigente = cambios.role && destinoDeRol(cambios.role) !== destinoDeRol(persona.role) ? null : asignacion
    const destinoActual = vigente?.cash_register_id ?? vigente?.location_id ?? ""
    try {
      if (!esEncargado && destino !== destinoActual) {
        if (destino === "") {
          if (vigente) await quitarAsignacion(client, vigente.id)
          vigente = null
        } else {
          vigente = await asignarPersonal(client, clubId, actual, destino, vigente)
        }
      }
    } catch {
      setError(
        `Se guardaron los datos de ${actual.full_name}, pero no se pudo cambiar la asignación. Intentá de nuevo.`,
      )
      setGuardando(false)
      onGuardado(actual, vigente, false)
      return
    }
    setGuardando(false)
    onGuardado(actual, vigente, true)
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <Campo id="edit-nombre" etiqueta="Nombre" error={errorNombre ?? undefined}>
        <Input id="edit-nombre" value={fullName} onChange={(e) => setFullName(e.target.value)} />
      </Campo>

      {esEncargado ? (
        <p className="text-sm text-muted-foreground">
          Rol: <span className="font-medium text-foreground">Encargado (panel web)</span>. El rol de un encargado no se
          cambia.
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {rolFijo(persona.role) ? (
            <p className="text-sm text-muted-foreground sm:col-span-2">
              Rol: <span className="font-medium text-foreground">{etiquetaRol(persona.role)}</span>. Este rol no se
              cambia.
            </p>
          ) : (
            <Campo id="edit-rol" etiqueta="Rol">
              <Selector
                id="edit-rol"
                value={role}
                onChange={(v) => {
                  setRole(v)
                  // Mismo tipo de destino que el rol guardado: vuelve su caja o
                  // barra; si no, arranca sin asignar.
                  setDestino(destinoDeRol(v) === destinoDeRol(persona.role) ? destinoOriginal : "")
                }}
                opciones={OPCIONES_POSNET}
              />
            </Campo>
          )}
          <Campo id="edit-asignacion" etiqueta={deCaja ? "Caja asignada" : "Barra asignada"}>
            <Selector
              id="edit-asignacion"
              value={destino}
              onChange={setDestino}
              vacio="Sin asignar"
              opciones={opciones}
            />
          </Campo>
          {opciones.length === 0 && (
            <p className="text-sm text-muted-foreground sm:col-span-2">
              No hay {deCaja ? "cajas" : "barras"} activas. Creálas en Cajas/Barras.
            </p>
          )}
        </div>
      )}

      <label className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border p-3">
        <span className="flex flex-col">
          <span className="text-sm font-medium">Activo</span>
          <span className="text-xs text-muted-foreground">
            {esEncargado
              ? "Inactivo no entra al panel."
              : persona.role === "orders"
                ? "Inactivo no ve los pedidos."
                : persona.role === "cashier_online" || persona.role === "cashier_online_rrpp" || persona.role === "cashier_mobile"
                ? "Inactivo no puede cobrar."
                : "Inactivo no entra al posnet."}
          </span>
        </span>
        <Switch checked={activo} onCheckedChange={setActivo} aria-label="Activo" />
      </label>

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onCancelar}>
          Cancelar
        </Button>
        <Button type="submit" disabled={guardando}>
          {guardando ? "Guardando..." : "Guardar cambios"}
        </Button>
      </div>
    </form>
  )
}

// Cambiar contrasena (admin-reset-password). Se escribe dos veces; la regla
// (largo, sin espacios en los bordes, no trivial) la valida el servidor.
type CambiarPasswordProps = {
  client: SupabaseClient
  clubId: string
  persona: Persona
  onCancelar: () => void
  onCambiado: () => void
}

function CambiarPasswordForm({ client, clubId, persona, onCancelar, onCambiado }: CambiarPasswordProps) {
  const [password, setPassword] = useState("")
  const [repetida, setRepetida] = useState("")
  const [errorPassword, setErrorPassword] = useState<string | null>(null)
  const [errorRepetida, setErrorRepetida] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    const eP =
      password.length < LARGO_MINIMO_PASSWORD
        ? `La contraseña debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres.`
        : password.trim() !== password
          ? "La contraseña no puede empezar ni terminar con espacios."
          : null
    const eR = eP === null && repetida !== password ? "Las dos contraseñas no coinciden." : null
    setErrorPassword(eP)
    setErrorRepetida(eR)
    if (eP || eR) return
    setGuardando(true)
    try {
      await cambiarPassword(client, clubId, persona.id, password)
      onCambiado()
    } catch (err) {
      setError(err instanceof ErrorDeAlta ? (err.errores.password ?? err.message) : "No se pudo cambiar la contraseña.")
    } finally {
      setPassword("")
      setRepetida("")
      setGuardando(false)
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <Campo id="password-nueva" etiqueta={`Contraseña nueva (al menos ${LARGO_MINIMO_PASSWORD} caracteres)`} error={errorPassword ?? undefined}>
        <Input
          id="password-nueva"
          type="password"
          autoComplete="new-password"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={72}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Campo>
      <Campo id="password-repetida" etiqueta="Repetir contraseña" error={errorRepetida ?? undefined}>
        <Input
          id="password-repetida"
          type="password"
          autoComplete="new-password"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={72}
          value={repetida}
          onChange={(e) => setRepetida(e.target.value)}
        />
      </Campo>
      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" className="h-11 md:h-9" onClick={onCancelar}>
          Cancelar
        </Button>
        <Button type="submit" className="h-11 md:h-9" disabled={guardando}>
          {guardando ? "Guardando…" : "Cambiar contraseña"}
        </Button>
      </div>
    </form>
  )
}

// Cambiar PIN (admin-reset-pin). Se escribe dos veces para no dejar a
// alguien afuera por un error de tipeo. El PIN no se guarda en el panel.
type CambiarPinProps = {
  client: SupabaseClient
  clubId: string
  persona: Persona
  onCancelar: () => void
  onCambiado: (desbloqueado: boolean) => void
}

function CambiarPinForm({ client, clubId, persona, onCancelar, onCambiado }: CambiarPinProps) {
  const [pin, setPin] = useState("")
  const [repetido, setRepetido] = useState("")
  const [errorPin, setErrorPin] = useState<string | null>(null)
  const [errorRepetido, setErrorRepetido] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    const ePin = !REGEX_PIN.test(pin) ? MENSAJE_PIN : esPinTrivial(pin) ? MENSAJE_PIN_TRIVIAL : null
    const eRep = ePin === null && repetido !== pin ? "Los dos PIN no coinciden." : null
    setErrorPin(ePin)
    setErrorRepetido(eRep)
    if (ePin || eRep) return
    setGuardando(true)
    try {
      const r = await cambiarPin(client, clubId, persona.id, pin)
      onCambiado(r.desbloqueado)
    } catch (err) {
      setError(err instanceof ErrorDeAlta ? (err.errores.pin ?? err.message) : "No se pudo cambiar el PIN.")
    } finally {
      setPin("")
      setRepetido("")
      setGuardando(false)
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <Campo id="pin-nuevo" etiqueta="PIN nuevo (6 a 12 letras o números)" error={errorPin ?? undefined}>
        <Input
          id="pin-nuevo"
          type="password"
          autoComplete="new-password"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={12}
          value={pin}
          onChange={(e) => setPin(limpiarPin(e.target.value))}
        />
      </Campo>
      <Campo id="pin-repetido" etiqueta="Repetir PIN" error={errorRepetido ?? undefined}>
        <Input
          id="pin-repetido"
          type="password"
          autoComplete="new-password"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={12}
          value={repetido}
          onChange={(e) => setRepetido(limpiarPin(e.target.value))}
        />
      </Campo>
      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" className="h-11 md:h-9" onClick={onCancelar}>
          Cancelar
        </Button>
        <Button type="submit" className="h-11 md:h-9" disabled={guardando}>
          {guardando ? "Guardando…" : "Cambiar PIN"}
        </Button>
      </div>
    </form>
  )
}
