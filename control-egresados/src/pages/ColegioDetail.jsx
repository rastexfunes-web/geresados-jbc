import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  getColegio,
  actualizarColegio,
  actualizarCuotasPendientesColegio,
  actualizarCantidadCuotasColegio,
  listAlumnos,
  crearAlumno,
  eliminarAlumno,
  listCuotasAlumno,
  resumenDeuda,
  hoyEnArgentina,
  montoConRecargo,
  copiarTalleFichaEnExtras,
} from "../data";
import { generarCuponCuota } from "../mercadopago";
import ContratoModal from "./ContratoModal";

export default function ColegioDetail() {
  const { colegioId } = useParams();
  const navigate = useNavigate();
  const [colegio, setColegio] = useState(null);
  const [alumnos, setAlumnos] = useState(null);
  const [resumenes, setResumenes] = useState({});
  const [extrasCuotas, setExtrasCuotas] = useState({});
  const [showModal, setShowModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [recalculando, setRecalculando] = useState(false);
  const [showWhatsappModal, setShowWhatsappModal] = useState(false);
  const [showConfirmacionApiModal, setShowConfirmacionApiModal] = useState(false);
  const [showCuponeraApiModal, setShowCuponeraApiModal] = useState(false);
  const [showExtractoModal, setShowExtractoModal] = useState(false);
  const [showContratoModal, setShowContratoModal] = useState(false);

  async function refresh() {
    const c = await getColegio(colegioId);
    if (!c) {
      navigate("/");
      return;
    }
    setColegio(c);
    const al = await listAlumnos(colegioId);
    setAlumnos(al);

    const entries = await Promise.all(
      al.map(async (a) => {
        const cuotas = await listCuotasAlumno(a.id);
        return [a.id, resumenDeuda(cuotas, c), cuotas.filter((q) => q.esExtra)];
      })
    );
    setResumenes(Object.fromEntries(entries.map(([id, r]) => [id, r])));
    setExtrasCuotas(Object.fromEntries(entries.map(([id, , ex]) => [id, ex])));
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colegioId]);

  if (!colegio) return <div className="empty">Cargando…</div>;

  const totalColegio = alumnos?.length
    ? ((colegio.montoSena || 0) + colegio.cantidadCuotas * colegio.montoCuota) * alumnos.length
    : 0;

  // Todos los extras de un alumno: los repartidos en cuotas (alumno.extras)
  // y los que quedaron como cobro aparte (cuotas con esExtra).
  function extrasDeAlumno(a) {
    const repartidos = (a.extras || []).map((ex) => ({ descripcion: ex.descripcion, talle: ex.talle }));
    const aparte = (extrasCuotas[a.id] || []).map((q) => ({ descripcion: q.descripcion, talle: q.talle }));
    return [...repartidos, ...aparte];
  }

  // "Remera (x2)" -> { tipo: "Remera", cantidad: 2 }
  function parseExtra(descripcion) {
    const m = String(descripcion || "").match(/^(.*?)\s*\(x(\d+)\)\s*$/i);
    return m ? { tipo: m[1].trim(), cantidad: Number(m[2]) } : { tipo: String(descripcion || "").trim(), cantidad: 1 };
  }

  // Texto del talle de una prenda: "M", o "M x2" si tiene una extra del mismo
  // talle. Si el extra es de otro talle se muestra aparte: "M / L".
  function celdaTalle(prenda, talleFicha, tiposExtra, a) {
    const porTalle = {};
    const sumarTalle = (talle, n) => {
      const t = String(talle || "").trim().toUpperCase() || "SIN TALLE";
      porTalle[t] = (porTalle[t] || 0) + n;
    };
    if (prenda) sumarTalle(talleFicha, 1);
    extrasDeAlumno(a).forEach((ex) => {
      const { tipo, cantidad } = parseExtra(ex.descripcion);
      if (tiposExtra.includes(tipo.toLowerCase())) {
        // Un extra sin talle se asume del mismo talle que la ficha.
        sumarTalle(ex.talle || talleFicha, cantidad);
      }
    });
    const partes = Object.entries(porTalle).map(([t, n]) => (n > 1 ? `${t} x${n}` : t));
    return partes.length ? partes.join(" / ") : "—";
  }

  function handleImprimirTalles() {
    const escH = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    const ordenados = [...alumnos].sort((x, y) =>
      `${x.apellido} ${x.nombre}`.localeCompare(`${y.apellido} ${y.nombre}`, "es")
    );
    const filas = ordenados
      .map((a) => {
        const remera = celdaTalle(a.prendaSuperior, a.talleSuperior, ["remera", "chomba"], a);
        const abrigo = celdaTalle(a.prendaAbrigo, a.talleAbrigo, ["buzo", "campera"], a);
        return `
        <tr>
          <td>${escH(a.nombre)}</td>
          <td>${escH(a.apellido)}</td>
          <td><strong>${escH(remera)}</strong>${a.prendaSuperior ? `<div class="prenda">${escH(a.prendaSuperior)}</div>` : ""}</td>
          <td><strong>${escH(abrigo)}</strong>${a.prendaAbrigo ? `<div class="prenda">${escH(a.prendaAbrigo)}</div>` : ""}</td>
        </tr>`;
      })
      .join("");

    // Conteo para producción: cuántas prendas de cada tipo y talle hay que hacer.
    const conteo = {};
    // Se normaliza el nombre de la prenda y el talle (mayúsculas/minúsculas y
    // espacios) para que "Remera", "REMERA" y "remera", o "s" y "S", se sumen juntos.
    const normPrenda = (t) => {
      const x = String(t || "").trim();
      return x ? x.charAt(0).toUpperCase() + x.slice(1).toLowerCase() : x;
    };
    const normTalle = (t) => String(t || "").trim().toUpperCase() || "sin talle";
    const sumar = (prenda, talle, cantidad) => {
      const p = normPrenda(prenda);
      const t = normTalle(talle);
      conteo[p] = conteo[p] || {};
      conteo[p][t] = (conteo[p][t] || 0) + cantidad;
    };
    alumnos.forEach((a) => {
      if (a.prendaSuperior) sumar(a.prendaSuperior, a.talleSuperior, 1);
      if (a.prendaAbrigo) sumar(a.prendaAbrigo, a.talleAbrigo, 1);
      // Los extras se suman a la misma fila de su prenda (ej: Remera extra
      // se suma a las Remeras) según el talle y la cantidad.
      extrasDeAlumno(a).forEach((ex) => {
        const { tipo, cantidad } = parseExtra(ex.descripcion);
        // Los emojis no llevan talle: van en la lista de bordados, no acá.
        if (tipo.toLowerCase() === "emoji") return;
        sumar(tipo, ex.talle, cantidad);
      });
    });

    const filasResumen = Object.entries(conteo)
      .map(([prenda, talles]) => {
        const detalle = Object.entries(talles)
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([talle, cant]) => `<td>${talle}: <strong>${cant}</strong></td>`)
          .join("");
        const total = Object.values(talles).reduce((acc, n) => acc + n, 0);
        return `<tr><td><strong>${prenda}</strong><br/>Total: <strong>${total}</strong></td>${detalle}</tr>`;
      })
      .join("");

    const html = `
      <html>
        <head>
          <title>Talles — ${colegio.nombre}</title>
          <style>
            body { font-family: Arial, sans-serif; padding: 24px; color: #17233F; }
            h1 { font-size: 20px; margin-bottom: 2px; }
            h2 { font-size: 15px; margin: 28px 0 10px; }
            .sub { color: #5B6472; font-size: 13px; margin-bottom: 20px; }
            table { width: 100%; border-collapse: collapse; font-size: 13px; }
            th, td { border: 1px solid #ccc; padding: 8px 10px; text-align: left; }
            th { background: #17233F; color: white; }
            tr:nth-child(even) { background: #F7F5EF; }
            .resumen td { border: 1px solid #ccc; }
            .prenda { font-size: 10px; color: #5B6472; }
          </style>
        </head>
        <body>
          <h1>${colegio.nombre} — Talles para producción</h1>
          <div class="sub">${alumnos.length} alumnos${colegio.fechaEntrega ? ` · Entrega estimada: ${formatFecha(colegio.fechaEntrega)}` : ""}</div>
          <table>
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Apellido</th>
                <th>Talle remera</th>
                <th>Talle buzo / campera</th>
              </tr>
            </thead>
            <tbody>${filas}</tbody>
          </table>

          <h2>Resumen para producción (cantidad por talle)</h2>
          <table class="resumen">
            <tbody>${filasResumen}</tbody>
          </table>
        </body>
      </html>
    `;

    const ventana = window.open("", "_blank");
    ventana.document.write(html);
    ventana.document.close();
    ventana.focus();
    ventana.print();
  }

  // Lista para el sector de bordados: nombre, apellido, talles, apodo y emoji.
  function handleImprimirBordados() {
    const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const ordenados = [...alumnos].sort((x, y) =>
      `${x.apellido} ${x.nombre}`.localeCompare(`${y.apellido} ${y.nombre}`, "es")
    );
    const filas = ordenados
      .map((a, i) => {
        const emojis = extrasDeAlumno(a)
          .map((ex) => parseExtra(ex.descripcion))
          .filter((x) => x.tipo.toLowerCase() === "emoji")
          .reduce((acc, x) => acc + x.cantidad, 0);
        const remera = celdaTalle(a.prendaSuperior, a.talleSuperior, ["remera", "chomba"], a);
        const abrigo = celdaTalle(a.prendaAbrigo, a.talleAbrigo, ["buzo", "campera"], a);
        return `
        <tr>
          <td>${i + 1}</td>
          <td>${esc(a.nombre)}</td>
          <td>${esc(a.apellido)}</td>
          <td><strong>${esc(remera)}</strong></td>
          <td><strong>${esc(abrigo)}</strong></td>
          <td>${esc(a.apodo || "—")}</td>
          <td>${emojis ? (emojis > 1 ? `Sí (x${emojis})` : "Sí") : "—"}</td>
        </tr>`;
      })
      .join("");

    const html = `
      <html>
        <head>
          <title>Bordados — ${esc(colegio.nombre)}</title>
          <style>
            body { font-family: Arial, sans-serif; padding: 24px; color: #17233F; }
            h1 { font-size: 20px; margin-bottom: 2px; }
            .sub { color: #5B6472; font-size: 13px; margin-bottom: 20px; }
            table { width: 100%; border-collapse: collapse; font-size: 13px; }
            th, td { border: 1px solid #ccc; padding: 8px 10px; text-align: left; }
            th { background: #17233F; color: white; }
            tr:nth-child(even) { background: #F7F5EF; }
          </style>
        </head>
        <body>
          <h1>${esc(colegio.nombre)} — Lista para bordados</h1>
          <div class="sub">${alumnos.length} alumnos${colegio.fechaEntrega ? ` · Entrega estimada: ${formatFecha(colegio.fechaEntrega)}` : ""}</div>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Nombre</th>
                <th>Apellido</th>
                <th>Talle remera</th>
                <th>Talle buzo</th>
                <th>Apodo</th>
                <th>Emoji</th>
              </tr>
            </thead>
            <tbody>${filas}</tbody>
          </table>
        </body>
      </html>
    `;

    const ventana = window.open("", "_blank");
    ventana.document.write(html);
    ventana.document.close();
    ventana.focus();
    ventana.print();
  }

  async function handleMarcarEntregado() {
    // Solo se puede dar de baja si nadie debe nada.
    if (alumnos.some((a) => !resumenes[a.id])) {
      alert("Todavía se están cargando los pagos de los alumnos. Esperá unos segundos y probá de nuevo.");
      return;
    }
    const conDeuda = alumnos.filter((a) => resumenes[a.id].saldo > 0.009);
    if (conDeuda.length > 0) {
      const saldo = conDeuda.reduce((acc, a) => acc + resumenes[a.id].saldo, 0);
      const nombres = conDeuda
        .slice(0, 8)
        .map((a) => `• ${a.apellido}, ${a.nombre}`)
        .join("\n");
      alert(
        `No se puede dar de baja: ${conDeuda.length} ${conDeuda.length === 1 ? "alumno tiene" : "alumnos tienen"} deuda ($${Math.round(saldo).toLocaleString("es-AR")} en total).\n\n${nombres}${conDeuda.length > 8 ? `\n…y ${conDeuda.length - 8} más` : ""}\n\nCuando todo esté cobrado, volvé a intentarlo.`
      );
      return;
    }
    if (
      !confirm(
        `¿Dar de baja "${colegio.nombre}" como entregado?\n\nNadie tiene deuda. Sale de la lista de colegios activos y del portal de pagos, y queda en "Colegios entregados". No se borra nada: alumnos, pagos y facturas siguen guardados y lo podés reactivar cuando quieras.`
      )
    )
      return;
    const fecha = prompt("Fecha de entrega (AAAA-MM-DD):", hoyEnArgentina());
    if (!fecha) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha.trim())) {
      alert("La fecha tiene que tener el formato AAAA-MM-DD, por ejemplo 2026-12-03.");
      return;
    }
    await actualizarColegio(colegio.id, { entregado: true, fechaEntregaReal: fecha.trim() });
    navigate("/entregados");
  }

  async function handleReactivarColegio() {
    if (!confirm(`¿Volver a poner "${colegio.nombre}" entre los colegios activos?`)) return;
    await actualizarColegio(colegio.id, { entregado: false, fechaEntregaReal: null });
    setColegio(await getColegio(colegioId));
  }

  async function handleCopiarTalleEnExtras() {
    if (
      !confirm(
        "A las remeras/chombas extra que no tienen talle les voy a poner el talle de la ficha del alumno. Las que ya tienen talle no se tocan. ¿Seguimos?"
      )
    )
      return;
    try {
      const n = await copiarTalleFichaEnExtras(alumnos, extrasCuotas);
      alert(n ? `Listo: se completó el talle en ${n} extra(s).` : "No había extras de remera sin talle para completar.");
      await refresh();
    } catch (err) {
      console.error(err);
      alert(`No se pudo completar: ${err.message || err}`);
    }
  }

  async function handleRecalcularConExtras() {
    if (
      !confirm(
        "¿Recalcular las cuotas pendientes de todos los alumnos, sumando de nuevo los extras que tengan cargados? No toca cuotas ya pagadas ni alumnos con precio personalizado."
      )
    ) {
      return;
    }
    setRecalculando(true);
    try {
      await actualizarCuotasPendientesColegio(colegio.id, {
        nuevoMontoCuota: colegio.montoCuota,
        nuevoMontoSena: colegio.montoSena,
      });
      await refresh();
    } finally {
      setRecalculando(false);
    }
  }

  return (
    <div>
      <div className="crumb"><Link to="/">Colegios</Link> / {colegio.nombre}</div>
      <div className="page-header">
        <div>
          <div className="eyebrow">Colegio</div>
          <h1>{colegio.nombre}</h1>
          {colegio.entregado && (
            <div style={{ fontSize: 13, color: "var(--slate)", marginTop: 4 }}>
              Colegio entregado{colegio.fechaEntregaReal ? ` el ${formatFecha(colegio.fechaEntregaReal)}` : ""}
            </div>
          )}
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {colegio.entregado ? (
            <button className="btn btn-gold" onClick={handleReactivarColegio}>Reactivar colegio</button>
          ) : (
            <button className="btn btn-gold" onClick={handleMarcarEntregado}>Marcar como entregado</button>
          )}
          <button className="btn btn-outline" onClick={() => setShowEditModal(true)}>
            Editar colegio
          </button>
          <button className="btn btn-outline" onClick={handleCopiarTalleEnExtras} disabled={!alumnos?.length}>
            Copiar talle a remeras extra
          </button>
          <button className="btn btn-outline" onClick={handleRecalcularConExtras} disabled={recalculando || !alumnos?.length}>
            {recalculando ? "Recalculando…" : "Recalcular cuotas (extras)"}
          </button>
          <button className="btn btn-outline" onClick={handleImprimirTalles} disabled={!alumnos?.length}>
            Imprimir talles
          </button>
          <button className="btn btn-outline" onClick={handleImprimirBordados} disabled={!alumnos?.length}>
            Imprimir bordados
          </button>
          <button className="btn btn-outline" onClick={() => setShowContratoModal(true)}>
            Contrato
          </button>
          <button className="btn btn-outline" onClick={() => setShowExtractoModal(true)} disabled={!alumnos?.length}>
            Extracto para delegada
          </button>
          <button className="btn btn-gold" onClick={() => setShowModal(true)}>
            + Nuevo alumno
          </button>
        </div>
      </div>

      <div className="card" style={{ padding: 20, marginBottom: 24, display: "flex", gap: 20 }}>
        {colegio.imagenUrl && (
          <img
            src={colegio.imagenUrl}
            alt={`Diseño ${colegio.nombre}`}
            style={{ width: 120, height: 120, objectFit: "cover", borderRadius: 8, flexShrink: 0 }}
          />
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 14, color: "var(--slate)" }}>
          <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
            <div><strong style={{ color: "var(--navy)" }}>{colegio.cantidadCuotas}</strong> cuotas por alumno</div>
            <div><strong style={{ color: "var(--navy)" }}>${Number(colegio.montoCuota).toLocaleString("es-AR")}</strong> por cuota</div>
            {colegio.montoSena > 0 && (
              <div><strong style={{ color: "var(--navy)" }}>${Number(colegio.montoSena).toLocaleString("es-AR")}</strong> de seña</div>
            )}
            <div><strong style={{ color: "var(--navy)" }}>{alumnos?.length ?? 0}</strong> alumnos cargados</div>
          </div>
          {colegio.fechaEntrega && (
            <div>Entrega aproximada: <strong style={{ color: "var(--navy)" }}>{formatFecha(colegio.fechaEntrega)}</strong></div>
          )}
          {colegio.recargoPorcentaje > 0 && (
            <div>Recargo por mora: <strong style={{ color: "var(--navy)" }}>{colegio.recargoPorcentaje}%</strong></div>
          )}
          {alumnos?.length > 0 && (
            <div>
              Importe total a cobrar ({alumnos.length} alumno{alumnos.length !== 1 ? "s" : ""}, cuotas + señas):{" "}
              <strong style={{ color: "var(--navy)" }}>${totalColegio.toLocaleString("es-AR")}</strong>
            </div>
          )}
        </div>
      </div>

      {alumnos?.length === 0 && (
        <div className="card empty">
          <h3>Sin alumnos todavía</h3>
          <p>Agregá el primer alumno de {colegio.nombre} para generar su plan de cuotas.</p>
        </div>
      )}

      {alumnos?.length > 0 && (
        <div className="card">
          <table className="table">
            <thead>
              <tr>
                <th>Alumno</th>
                <th>Cuotas</th>
                <th>Pagado</th>
                <th>Saldo</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {alumnos.map((a) => {
                const r = resumenes[a.id];
                return (
                  <tr key={a.id} className="clickable" onClick={() => navigate(`/colegios/${colegioId}/alumnos/${a.id}`)}>
                    <td>
                      <strong>{a.apellido}, {a.nombre}</strong>
                      {a.apodo && <span style={{ color: "var(--slate)" }}> "{a.apodo}"</span>}
                      <div style={{ fontSize: 12, color: "var(--slate)" }}>
                        {[a.prendaSuperior, a.prendaAbrigo, a.telefono].filter(Boolean).join(" · ")}
                      </div>
                    </td>
                    <td>{r ? `${r.cuotasPagas} / ${r.cuotasTotales}` : "…"}</td>
                    <td>{r ? `$${r.pagado.toLocaleString("es-AR")}` : "…"}</td>
                    <td>
                      {r && (
                        <span className={`badge ${r.saldo === 0 ? "badge-green" : "badge-rust"}`}>
                          {r.saldo === 0 ? "Al día" : `$${r.saldo.toLocaleString("es-AR")}`}
                        </span>
                      )}
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <button
                        className="btn btn-danger btn-sm"
                        onClick={async () => {
                          if (confirm(`¿Eliminar a ${a.nombre} ${a.apellido}? Se borran también sus cuotas.`)) {
                            await eliminarAlumno(a.id);
                            refresh();
                          }
                        }}
                      >
                        Eliminar
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {showModal && (
        <NuevoAlumnoModal
          colegio={colegio}
          onClose={() => setShowModal(false)}
          onCreated={() => {
            setShowModal(false);
            refresh();
          }}
        />
      )}

      {showEditModal && (
        <EditarColegioModal
          colegio={colegio}
          onClose={() => setShowEditModal(false)}
          onSaved={() => {
            setShowEditModal(false);
            refresh();
          }}
        />
      )}

      {showWhatsappModal && (
        <EnviarWhatsappModal colegio={colegio} alumnos={alumnos} onClose={() => setShowWhatsappModal(false)} />
      )}

      {showConfirmacionApiModal && (
        <ConfirmacionContactoApiModal
          colegio={colegio}
          alumnos={alumnos}
          onClose={() => setShowConfirmacionApiModal(false)}
        />
      )}

      {showCuponeraApiModal && (
        <CuponeraApiModal colegio={colegio} alumnos={alumnos} onClose={() => setShowCuponeraApiModal(false)} />
      )}

      {showContratoModal && (
        <ContratoModal
          colegio={colegio}
          alumnos={alumnos}
          onClose={() => setShowContratoModal(false)}
          onSaved={async () => setColegio(await getColegio(colegioId))}
        />
      )}

      {showExtractoModal && (
        <ExtractoDelegadaModal colegio={colegio} alumnos={alumnos} onClose={() => setShowExtractoModal(false)} />
      )}
    </div>
  );
}

function formatFecha(fechaISO) {
  const [y, m, d] = fechaISO.split("-");
  return `${d}/${m}/${y}`;
}

async function enviarWhatsappApi(telefono, tipo, parametros) {
  const resp = await fetch("/api/enviar-whatsapp-template", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ telefono, tipo, parametros }),
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data.error || "Error al enviar");
  }
  return data;
}

function ConfirmacionContactoApiModal({ colegio, alumnos, onClose }) {
  const [enviando, setEnviando] = useState(false);
  const [resultados, setResultados] = useState(null);

  const conTelefono = alumnos.filter((a) => a.telefono);
  const sinTelefono = alumnos.filter((a) => !a.telefono);

  async function handleEnviar() {
    setEnviando(true);
    const nuevosResultados = [];
    for (const alumno of conTelefono) {
      try {
        await enviarWhatsappApi(alumno.telefono, "confirmacion", [alumno.nombre]);
        nuevosResultados.push({ alumno, ok: true });
      } catch (err) {
        nuevosResultados.push({ alumno, ok: false, error: err.message });
      }
      setResultados([...nuevosResultados]);
    }
    setEnviando(false);
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ width: 520, maxHeight: "80vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
        <h2>Confirmar contacto — {colegio.nombre}</h2>
        <p style={{ fontSize: 13, color: "var(--slate)" }}>
          Se manda la plantilla de confirmación de contacto a los {conTelefono.length} alumno{conTelefono.length !== 1 ? "s" : ""} con teléfono cargado.
        </p>
        {sinTelefono.length > 0 && (
          <p style={{ fontSize: 12, color: "var(--rust)" }}>
            {sinTelefono.length} alumno(s) sin teléfono cargado no van a recibir nada: {sinTelefono.map((a) => `${a.apellido}, ${a.nombre}`).join(" · ")}
          </p>
        )}

        {resultados && (
          <div className="card" style={{ padding: 10, marginBottom: 12, maxHeight: 200, overflowY: "auto" }}>
            {resultados.map((r, i) => (
              <div key={i} style={{ fontSize: 13, color: r.ok ? "var(--green)" : "var(--rust)" }}>
                {r.ok ? "✓" : "✗"} {r.alumno.apellido}, {r.alumno.nombre} {r.error ? `— ${r.error}` : ""}
              </div>
            ))}
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cerrar</button>
          <button
            type="button"
            className="btn btn-gold"
            onClick={handleEnviar}
            disabled={enviando || conTelefono.length === 0}
          >
            {enviando ? `Enviando… (${resultados?.length || 0}/${conTelefono.length})` : "Enviar a todo el curso"}
          </button>
        </div>
      </div>
    </div>
  );
}

function CuponeraApiModal({ colegio, alumnos, onClose }) {
  const [numeroElegido, setNumeroElegido] = useState(null);
  const [items, setItems] = useState(null);
  const [progreso, setProgreso] = useState(0);
  const [enviando, setEnviando] = useState(false);
  const [resultados, setResultados] = useState(null);

  const opciones = [
    { numero: 0, label: "Seña" },
    ...Array.from({ length: colegio.cantidadCuotas }, (_, i) => ({
      numero: i + 1,
      label: `Cuota ${i + 1}`,
    })),
  ];

  useEffect(() => {
    if (numeroElegido === null) return;
    let cancelado = false;
    setItems(null);
    setProgreso(0);
    setResultados(null);

    async function preparar() {
      const pendientes = [];
      for (const alumno of alumnos) {
        if (!alumno.telefono) continue;
        const cuotas = await listCuotasAlumno(alumno.id);
        const cuota = cuotas.find(
          (c) => (numeroElegido === 0 ? c.esSena : !c.esSena && !c.esExtra && c.numero === numeroElegido)
        );
        if (cuota && cuota.estado !== "pagada") {
          pendientes.push({ alumno, cuota });
        }
      }
      if (cancelado) return;

      for (let i = 0; i < pendientes.length; i++) {
        const { alumno, cuota } = pendientes[i];
        if (!cuota.mpInitPoint) {
          try {
            const link = await generarCuponCuota(cuota, alumno, colegio);
            cuota.mpInitPoint = link;
          } catch {
            // sigue sin link; el envío por API va a fallar para este caso puntual
          }
        }
        if (cancelado) return;
        setProgreso(i + 1);
      }
      if (!cancelado) setItems(pendientes);
    }

    preparar();
    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [numeroElegido]);

  const label = numeroElegido === 0 ? "Seña" : `Cuota ${numeroElegido}`;

  async function handleEnviarTodos() {
    setEnviando(true);
    const nuevosResultados = [];
    for (const { alumno, cuota } of items) {
      try {
        if (!cuota.mpInitPoint) throw new Error("sin cupón generado");
        const detalle = cuota.esSena ? "Seña" : `Cuota ${cuota.numero}`;
        await enviarWhatsappApi(alumno.telefono, "cuponera", [
          alumno.nombre,
          detalle,
          colegio.nombre,
          cuota.mpInitPoint,
        ]);
        nuevosResultados.push({ alumno, ok: true });
      } catch (err) {
        nuevosResultados.push({ alumno, ok: false, error: err.message });
      }
      setResultados([...nuevosResultados]);
    }
    setEnviando(false);
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ width: 560, maxHeight: "80vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
        <h2>Enviar cupones (todo el curso) — {colegio.nombre}</h2>

        <div className="field">
          <label>¿Qué querés enviar?</label>
          <div className="chip-group">
            {opciones.map((op) => (
              <button
                key={op.numero}
                type="button"
                className={`chip ${numeroElegido === op.numero ? "selected" : ""}`}
                onClick={() => setNumeroElegido(op.numero)}
              >
                {op.label}
              </button>
            ))}
          </div>
        </div>

        {numeroElegido !== null && items === null && (
          <p style={{ fontSize: 14, color: "var(--slate)" }}>
            Preparando cupones… {progreso} / {alumnos.length}
          </p>
        )}

        {items?.length === 0 && (
          <p style={{ fontSize: 14, color: "var(--slate)" }}>
            Nadie tiene esa {numeroElegido === 0 ? "seña" : "cuota"} pendiente (o no tienen teléfono cargado).
          </p>
        )}

        {items?.length > 0 && !resultados && (
          <p style={{ fontSize: 13, color: "var(--slate)" }}>
            {items.length} alumno{items.length !== 1 ? "s" : ""} listo{items.length !== 1 ? "s" : ""} para recibir {label.toLowerCase()} por WhatsApp.
          </p>
        )}

        {resultados && (
          <div className="card" style={{ padding: 10, marginBottom: 12, maxHeight: 220, overflowY: "auto" }}>
            {resultados.map((r, i) => (
              <div key={i} style={{ fontSize: 13, color: r.ok ? "var(--green)" : "var(--rust)" }}>
                {r.ok ? "✓" : "✗"} {r.alumno.apellido}, {r.alumno.nombre} {r.error ? `— ${r.error}` : ""}
              </div>
            ))}
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cerrar</button>
          {items?.length > 0 && (
            <button
              type="button"
              className="btn btn-gold"
              onClick={handleEnviarTodos}
              disabled={enviando}
            >
              {enviando ? `Enviando… (${resultados?.length || 0}/${items.length})` : "Enviar a todo el curso"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function EnviarWhatsappModal({ colegio, alumnos, onClose }) {
  const [numeroElegido, setNumeroElegido] = useState(null); // 0 = seña, 1..N = cuotas
  const [items, setItems] = useState(null);
  const [progreso, setProgreso] = useState(0);
  const [enviados, setEnviados] = useState({});

  const opciones = [
    { numero: 0, label: "Seña" },
    ...Array.from({ length: colegio.cantidadCuotas }, (_, i) => ({
      numero: i + 1,
      label: `Cuota ${i + 1}`,
    })),
  ];

  useEffect(() => {
    if (numeroElegido === null) return;
    let cancelado = false;
    setItems(null);
    setProgreso(0);
    setEnviados({});

    async function preparar() {
      const pendientes = [];
      for (const alumno of alumnos) {
        const cuotas = await listCuotasAlumno(alumno.id);
        const cuota = cuotas.find(
          (c) => (numeroElegido === 0 ? c.esSena : !c.esSena && !c.esExtra && c.numero === numeroElegido)
        );
        if (cuota && cuota.estado !== "pagada") {
          pendientes.push({ alumno, cuota });
        }
      }
      if (cancelado) return;

      // Genera el cupón de las que todavía no lo tengan, una por una.
      for (let i = 0; i < pendientes.length; i++) {
        const { alumno, cuota } = pendientes[i];
        if (!cuota.mpInitPoint) {
          try {
            const link = await generarCuponCuota(cuota, alumno, colegio);
            cuota.mpInitPoint = link;
          } catch {
            // si falla, lo dejamos sin link; el mensaje de WhatsApp avisa igual
          }
        }
        if (cancelado) return;
        setProgreso(i + 1);
      }
      if (!cancelado) setItems(pendientes);
    }

    preparar();
    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [numeroElegido]);

  function linkWhatsappPara(alumno, cuota) {
    const detalle = cuota.esSena ? "la seña" : `la cuota #${cuota.numero}`;
    const monto = montoConRecargo(cuota, colegio);
    const mensaje = cuota.mpInitPoint
      ? `Hola ${alumno.nombre}! Te paso el link para pagar ${detalle} de ${colegio.nombre} ($${Number(monto).toLocaleString("es-AR")}): ${cuota.mpInitPoint}`
      : `Hola ${alumno.nombre}! Te recuerdo ${detalle} de ${colegio.nombre} ($${Number(monto).toLocaleString("es-AR")}).`;
    const telefono = (alumno.telefono || "").replace(/\D/g, "");
    const base = telefono ? `https://wa.me/${telefono}` : "https://wa.me/";
    return `${base}?text=${encodeURIComponent(mensaje)}`;
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ width: 560, maxHeight: "80vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
        <h2>Enviar por WhatsApp — {colegio.nombre}</h2>

        <div className="field">
          <label>¿Qué querés enviar?</label>
          <div className="chip-group">
            {opciones.map((op) => (
              <button
                key={op.numero}
                type="button"
                className={`chip ${numeroElegido === op.numero ? "selected" : ""}`}
                onClick={() => setNumeroElegido(op.numero)}
              >
                {op.label}
              </button>
            ))}
          </div>
        </div>

        {numeroElegido !== null && items === null && (
          <p style={{ fontSize: 14, color: "var(--slate)" }}>
            Preparando cupones… {progreso} / {alumnos.length}
          </p>
        )}

        {items?.length === 0 && (
          <p style={{ fontSize: 14, color: "var(--slate)" }}>
            Ningún alumno tiene esa {numeroElegido === 0 ? "seña" : "cuota"} pendiente.
          </p>
        )}

        {items?.length > 0 && (
          <>
            <p style={{ fontSize: 13, color: "var(--slate)" }}>
              {items.length} alumno{items.length !== 1 ? "s" : ""} con esta pendiente. Hacé click en "Enviar" de a uno — cada uno abre WhatsApp con el mensaje ya armado.
            </p>
            <table className="table">
              <thead>
                <tr>
                  <th>Alumno</th>
                  <th>Monto</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {items.map(({ alumno, cuota }) => (
                  <tr key={alumno.id}>
                    <td>{alumno.apellido}, {alumno.nombre}</td>
                    <td>${Number(montoConRecargo(cuota, colegio)).toLocaleString("es-AR")}</td>
                    <td>
                      <a
                        className={`btn btn-sm ${enviados[alumno.id] ? "btn-ghost" : "btn-gold"}`}
                        href={linkWhatsappPara(alumno, cuota)}
                        target="_blank"
                        rel="noreferrer"
                        onClick={() => setEnviados((prev) => ({ ...prev, [alumno.id]: true }))}
                      >
                        {enviados[alumno.id] ? "✓ Enviado" : "Enviar"}
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}

function ExtractoDelegadaModal({ colegio, alumnos, onClose }) {
  const [numeroElegido, setNumeroElegido] = useState(null); // 0 = seña, 1..N = cuotas
  const [datos, setDatos] = useState(null);
  const [telefono, setTelefono] = useState(colegio.telefonoDelegada || "");
  const [nombreDelegada, setNombreDelegada] = useState(colegio.nombreDelegada || "");
  const [copiado, setCopiado] = useState(false);

  const opciones = [
    { numero: 0, label: "Seña" },
    ...Array.from({ length: colegio.cantidadCuotas }, (_, i) => ({
      numero: i + 1,
      label: `Cuota ${i + 1}`,
    })),
  ];

  useEffect(() => {
    if (numeroElegido === null) return;
    let cancelado = false;
    setDatos(null);

    async function preparar() {
      const filas = [];
      for (const alumno of alumnos) {
        const cuotas = await listCuotasAlumno(alumno.id);
        const cuota = cuotas.find(
          (c) => (numeroElegido === 0 ? c.esSena : !c.esSena && !c.esExtra && c.numero === numeroElegido)
        );
        if (cuota) {
          filas.push({ alumno, cuota });
        }
      }
      if (!cancelado) {
        filas.sort((a, b) => a.alumno.apellido.localeCompare(b.alumno.apellido));
        setDatos(filas);
      }
    }

    preparar();
    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [numeroElegido]);

  const label = numeroElegido === 0 ? "Seña" : `Cuota ${numeroElegido}`;

  const pagados = datos?.filter((f) => f.cuota.estado === "pagada") || [];
  const pendientes = datos?.filter((f) => f.cuota.estado !== "pagada") || [];
  const totalPendiente = pendientes.reduce((acc, f) => acc + montoConRecargo(f.cuota, colegio), 0);

  function textoExtracto() {
    const lineasPendientes = pendientes
      .map((f) => `- ${f.alumno.apellido}, ${f.alumno.nombre}: $${Number(montoConRecargo(f.cuota, colegio)).toLocaleString("es-AR")}`)
      .join("\n");
    const lineasPagados = pagados.map((f) => `- ${f.alumno.apellido}, ${f.alumno.nombre}`).join("\n");
    const saludo = nombreDelegada
      ? `Hola ${nombreDelegada}, te envío el resumen de pagos de los compañeros!!\n\n`
      : "";

    return (
      saludo +
      `*${colegio.nombre} — ${label}*\n\n` +
      `✅ Pagaron (${pagados.length}):\n${lineasPagados || "—"}\n\n` +
      `⏳ Faltan (${pendientes.length}):\n${lineasPendientes || "—"}\n\n` +
      `Total pendiente: $${totalPendiente.toLocaleString("es-AR")}`
    );
  }

  function linkWhatsappExtracto() {
    const tel = telefono.replace(/\D/g, "");
    const base = tel ? `https://wa.me/${tel}` : "https://wa.me/";
    return `${base}?text=${encodeURIComponent(textoExtracto())}`;
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ width: 560, maxHeight: "80vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
        <h2>Extracto para la delegada — {colegio.nombre}</h2>

        <div className="field">
          <label>¿De qué querés el extracto?</label>
          <div className="chip-group">
            {opciones.map((op) => (
              <button
                key={op.numero}
                type="button"
                className={`chip ${numeroElegido === op.numero ? "selected" : ""}`}
                onClick={() => setNumeroElegido(op.numero)}
              >
                {op.label}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label>Nombre de la delegada</label>
          <input
            value={nombreDelegada}
            onChange={(e) => setNombreDelegada(e.target.value)}
            placeholder="Ej: María"
          />
        </div>

        <div className="field">
          <label>Teléfono de la delegada</label>
          <input
            value={telefono}
            onChange={(e) => setTelefono(e.target.value)}
            placeholder="Ej: 3411234567"
          />
        </div>

        {numeroElegido !== null && datos === null && (
          <p style={{ fontSize: 14, color: "var(--slate)" }}>Preparando extracto…</p>
        )}

        {datos?.length === 0 && (
          <p style={{ fontSize: 14, color: "var(--slate)" }}>
            Ningún alumno tiene esa {numeroElegido === 0 ? "seña" : "cuota"} cargada.
          </p>
        )}

        {datos?.length > 0 && (
          <>
            <div className="card" style={{ padding: 14, marginBottom: 16, fontSize: 13, color: "var(--slate)" }}>
              <strong style={{ color: "var(--navy)" }}>{pagados.length}</strong> pagaron ·{" "}
              <strong style={{ color: "var(--rust)" }}>{pendientes.length}</strong> faltan ·{" "}
              saldo pendiente <strong style={{ color: "var(--navy)" }}>${totalPendiente.toLocaleString("es-AR")}</strong>
            </div>
            <pre
              style={{
                whiteSpace: "pre-wrap",
                fontSize: 13,
                background: "var(--cream)",
                border: "1px solid var(--line)",
                borderRadius: 8,
                padding: 12,
                marginBottom: 16,
                fontFamily: "inherit",
              }}
            >
              {textoExtracto()}
            </pre>
          </>
        )}

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cerrar</button>
          {datos?.length > 0 && (
            <>
              <button
                type="button"
                className="btn btn-outline"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(textoExtracto());
                    setCopiado(true);
                    setTimeout(() => setCopiado(false), 2000);
                  } catch {
                    // si el navegador bloquea el clipboard, no rompemos nada
                  }
                }}
              >
                {copiado ? "✓ Copiado" : "Copiar"}
              </button>
              <a className="btn btn-gold" href={linkWhatsappExtracto()} target="_blank" rel="noreferrer">
                Enviar por WhatsApp
              </a>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function EditarColegioModal({ colegio, onClose, onSaved }) {
  const [nombre, setNombre] = useState(colegio.nombre || "");
  const [cantidadCuotas, setCantidadCuotas] = useState(colegio.cantidadCuotas || 1);
  const [montoCuota, setMontoCuota] = useState(colegio.montoCuota || "");
  const [montoSena, setMontoSena] = useState(colegio.montoSena || "");
  const [fechaEntrega, setFechaEntrega] = useState(colegio.fechaEntrega || "");
  const [imagenUrl, setImagenUrl] = useState(colegio.imagenUrl || "");
  const [fechaPrimerVencimiento, setFechaPrimerVencimiento] = useState(colegio.fechaPrimerVencimiento || "");
  const [frecuenciaDias, setFrecuenciaDias] = useState(colegio.frecuenciaDias || 30);
  const [recargoPorcentaje, setRecargoPorcentaje] = useState(colegio.recargoPorcentaje || "");
  const [telefonoDelegada, setTelefonoDelegada] = useState(colegio.telefonoDelegada || "");
  const [nombreDelegada, setNombreDelegada] = useState(colegio.nombreDelegada || "");
  const [preciosExtras, setPreciosExtras] = useState({
    Remera: colegio.preciosExtras?.Remera ?? "",
    Chomba: colegio.preciosExtras?.Chomba ?? "",
    Buzo: colegio.preciosExtras?.Buzo ?? "",
    Campera: colegio.preciosExtras?.Campera ?? "",
    Emoji: colegio.preciosExtras?.Emoji ?? "",
  });
  const [aplicarAAlumnos, setAplicarAAlumnos] = useState(false);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const nuevoMontoCuota = Number(montoCuota) || 0;
      const nuevoMontoSena = Number(montoSena) || 0;
      const nuevaCantidadCuotas = Number(cantidadCuotas) || 1;
      const colegioActualizado = {
        nombre,
        cantidadCuotas: nuevaCantidadCuotas,
        montoCuota: nuevoMontoCuota,
        montoSena: nuevoMontoSena,
        fechaEntrega,
        imagenUrl,
        fechaPrimerVencimiento,
        frecuenciaDias: Number(frecuenciaDias) || 30,
        recargoPorcentaje: Number(recargoPorcentaje) || 0,
        telefonoDelegada,
        nombreDelegada,
        preciosExtras: Object.fromEntries(
          Object.entries(preciosExtras).map(([k, v]) => [k, Number(v) || 0])
        ),
      };
      await actualizarColegio(colegio.id, colegioActualizado);
      if (aplicarAAlumnos) {
        const resultadoMonto = await actualizarCuotasPendientesColegio(colegio.id, {
          nuevoMontoCuota,
          nuevoMontoSena,
        });
        // Siempre revisamos la cantidad de cuotas de cada alumno contra la
        // nueva configuración (no solo cuando cambia el número del colegio),
        // porque puede haber quedado desactualizada de un guardado anterior
        // sin este check tildado.
        const resultadoCantidad = await actualizarCantidadCuotasColegio(colegio.id, { ...colegio, ...colegioActualizado });
        const partes = [
          `${resultadoMonto.actualizadas} cuota(s) con el monto actualizado`,
          `${resultadoCantidad.agregadas} agregada(s)`,
          `${resultadoCantidad.quitadas} quitada(s)`,
        ];
        let mensaje = `Listo: ${partes.join(", ")}.`;
        if (resultadoMonto.personalizados > 0) {
          mensaje += ` (${resultadoMonto.personalizados} alumno(s) con precio personalizado no se tocaron.)`;
        }
        alert(mensaje);
      }
      onSaved();
    } catch (err) {
      console.error(err);
      alert(`Ocurrió un error al guardar: ${err.message || err}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Editar {colegio.nombre}</h2>
        <form onSubmit={handleSubmit}>
          <div className="field">
            <label>Nombre del colegio</label>
            <input value={nombre} onChange={(e) => setNombre(e.target.value)} required autoFocus />
          </div>
          <div className="form-row">
            <div className="field">
              <label>Cantidad de cuotas</label>
              <input
                type="number"
                min="1"
                value={cantidadCuotas}
                onChange={(e) => setCantidadCuotas(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Monto por cuota ($)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={montoCuota}
                onChange={(e) => setMontoCuota(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="field">
            <label>Seña ($)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={montoSena}
              onChange={(e) => setMontoSena(e.target.value)}
              placeholder="0"
            />
          </div>
          <div className="field">
            <label>Fecha de entrega aproximada</label>
            <input type="date" value={fechaEntrega} onChange={(e) => setFechaEntrega(e.target.value)} />
          </div>
          <div className="field">
            <label>Link a la foto del diseño</label>
            <input type="url" placeholder="https://..." value={imagenUrl} onChange={(e) => setImagenUrl(e.target.value)} />
          </div>
          <div className="form-row">
            <div className="field">
              <label>Vencimiento 1° cuota</label>
              <input
                type="date"
                value={fechaPrimerVencimiento}
                onChange={(e) => setFechaPrimerVencimiento(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Frecuencia entre cuotas (días)</label>
              <input
                type="number"
                min="1"
                value={frecuenciaDias}
                onChange={(e) => setFrecuenciaDias(e.target.value)}
              />
            </div>
          </div>
          <div className="field">
            <label>Recargo por pago fuera de término (%)</label>
            <input
              type="number"
              min="0"
              step="0.1"
              value={recargoPorcentaje}
              onChange={(e) => setRecargoPorcentaje(e.target.value)}
              placeholder="0"
            />
          </div>
          <div className="field">
            <label>Nombre de la delegada (opcional)</label>
            <input
              value={nombreDelegada}
              onChange={(e) => setNombreDelegada(e.target.value)}
              placeholder="Ej: María"
            />
          </div>
          <div className="field">
            <label>Teléfono de la delegada (opcional)</label>
            <input
              value={telefonoDelegada}
              onChange={(e) => setTelefonoDelegada(e.target.value)}
              placeholder="Ej: 3411234567"
            />
          </div>
          <div className="field">
            <label>Precio de los extras (por unidad, opcional)</label>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: 10 }}>
              {Object.keys(preciosExtras).map((tipo) => (
                <div className="field" key={tipo}>
                  <label style={{ fontSize: 12 }}>{tipo} ($)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={preciosExtras[tipo]}
                    onChange={(e) => setPreciosExtras({ ...preciosExtras, [tipo]: e.target.value })}
                    placeholder="0"
                  />
                </div>
              ))}
            </div>
            <p style={{ fontSize: 12, color: "var(--slate)", margin: 0 }}>
              Al agregar un extra se carga solo este importe. Dejalo vacío o en 0 para cargarlo a mano.
            </p>
          </div>
          <p style={{ fontSize: 12, color: "var(--slate)" }}>
            Cambiar la cantidad de cuotas, el vencimiento o el recargo solo afecta a los alumnos que cargues de ahora en adelante.
          </p>
          <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 13, color: "var(--navy)", marginBottom: 16, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={aplicarAAlumnos}
              onChange={(e) => setAplicarAAlumnos(e.target.checked)}
              style={{ marginTop: 3 }}
            />
            <span>
              Aplicar el nuevo monto de cuota (${Number(montoCuota) || 0}), de seña (${Number(montoSena) || 0}) y la cantidad de cuotas ({Number(cantidadCuotas) || 0}) también a los alumnos que ya tenía cargados este colegio (no toca cuotas ya pagadas, ni alumnos con un plan personalizado).
            </span>
          </label>
          <div className="modal-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Guardando…" : "Guardar cambios"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const PRENDAS_SUPERIOR = ["Remera", "Chomba"];
const PRENDAS_ABRIGO = ["Campera", "Buzo"];

function NuevoAlumnoModal({ colegio, onClose, onCreated }) {
  const [nombre, setNombre] = useState("");
  const [apellido, setApellido] = useState("");
  const [apodo, setApodo] = useState("");
  const [dni, setDni] = useState("");
  const [telefono, setTelefono] = useState("");
  const [prendaSuperior, setPrendaSuperior] = useState("");
  const [prendaAbrigo, setPrendaAbrigo] = useState("");
  const [talleSuperior, setTalleSuperior] = useState("");
  const [talleAbrigo, setTalleAbrigo] = useState("");
  const [montoCuotaPersonalizado, setMontoCuotaPersonalizado] = useState("");
  const [montoSenaPersonalizado, setMontoSenaPersonalizado] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await crearAlumno(
        {
          colegioId: colegio.id,
          nombre,
          apellido,
          apodo,
          dni,
          telefono,
          prendaSuperior,
          prendaAbrigo,
          talleSuperior,
          talleAbrigo,
          montoCuotaPersonalizado,
          montoSenaPersonalizado,
        },
        colegio
      );
      onCreated();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Nuevo alumno — {colegio.nombre}</h2>
        <form onSubmit={handleSubmit}>
          <div className="form-row">
            <div className="field">
              <label>Nombre</label>
              <input value={nombre} onChange={(e) => setNombre(e.target.value)} required autoFocus />
            </div>
            <div className="field">
              <label>Apellido</label>
              <input value={apellido} onChange={(e) => setApellido(e.target.value)} required />
            </div>
          </div>
          <div className="field">
            <label>Apodo (opcional)</label>
            <input value={apodo} onChange={(e) => setApodo(e.target.value)} />
          </div>
          <div className="field">
            <label>Remera o chomba</label>
            <div className="chip-group">
              {PRENDAS_SUPERIOR.map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`chip ${prendaSuperior === p ? "selected" : ""}`}
                  onClick={() => setPrendaSuperior(prendaSuperior === p ? "" : p)}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <label>Talle remera/chomba (opcional)</label>
            <input value={talleSuperior} onChange={(e) => setTalleSuperior(e.target.value)} placeholder="S, M, L, 12, 14…" />
          </div>
          <div className="field">
            <label>Campera o buzo</label>
            <div className="chip-group">
              {PRENDAS_ABRIGO.map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`chip ${prendaAbrigo === p ? "selected" : ""}`}
                  onClick={() => setPrendaAbrigo(prendaAbrigo === p ? "" : p)}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <label>Talle buzo/campera (opcional)</label>
            <input value={talleAbrigo} onChange={(e) => setTalleAbrigo(e.target.value)} placeholder="S, M, L, 12, 14…" />
          </div>
          <div className="form-row">
            <div className="field">
              <label>DNI (opcional)</label>
              <input value={dni} onChange={(e) => setDni(e.target.value)} />
            </div>
            <div className="field">
              <label>Teléfono (opcional)</label>
              <input value={telefono} onChange={(e) => setTelefono(e.target.value)} />
            </div>
          </div>

          <div className="form-row">
            <div className="field">
              <label>Monto de cuota personalizado (opcional)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={montoCuotaPersonalizado}
                onChange={(e) => setMontoCuotaPersonalizado(e.target.value)}
                placeholder={`Estándar: $${Number(colegio.montoCuota).toLocaleString("es-AR")}`}
              />
            </div>
            <div className="field">
              <label>Seña personalizada (opcional)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={montoSenaPersonalizado}
                onChange={(e) => setMontoSenaPersonalizado(e.target.value)}
                placeholder={`Estándar: $${Number(colegio.montoSena || 0).toLocaleString("es-AR")}`}
              />
            </div>
          </div>
          <p style={{ fontSize: 12, color: "var(--slate)" }}>
            Usalo si este alumno lleva un plan reducido (ej: solo remera, sin buzo/campera) y hay que cobrarle un monto distinto al del resto del colegio.
          </p>

          <p style={{ fontSize: 13, color: "var(--slate)" }}>
            Se van a generar automáticamente {colegio.cantidadCuotas} cuotas de $
            {Number(montoCuotaPersonalizado || colegio.montoCuota).toLocaleString("es-AR")} para este alumno.
          </p>
          <div className="modal-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose}>Cancelar</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Creando…" : "Crear alumno"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
