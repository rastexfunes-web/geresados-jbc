import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { listColegios, actualizarColegio } from "../data";

function formatFecha(iso) {
  if (!iso) return "sin fecha";
  const [y, m, d] = String(iso).split("-");
  return `${d}/${m}/${y}`;
}

export default function ColegiosEntregados() {
  const [colegios, setColegios] = useState(null);

  async function refresh() {
    const todos = await listColegios();
    const entregados = todos
      .filter((c) => c.entregado)
      .sort((a, b) => String(b.fechaEntregaReal || "").localeCompare(String(a.fechaEntregaReal || "")));
    setColegios(entregados);
  }

  useEffect(() => {
    refresh();
  }, []);

  async function handleReactivar(c) {
    if (!confirm(`¿Volver a poner "${c.nombre}" entre los colegios activos?`)) return;
    await actualizarColegio(c.id, { entregado: false, fechaEntregaReal: null });
    refresh();
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="eyebrow">Panel</div>
          <h1>Colegios entregados</h1>
        </div>
      </div>

      {colegios === null && <div className="empty">Cargando…</div>}

      {colegios?.length === 0 && (
        <div className="card empty">
          <h3>Todavía no hay colegios entregados</h3>
          <p>Cuando entregues la mercadería de un colegio, entrá a su ficha y tocá "Marcar como entregado".</p>
        </div>
      )}

      {colegios?.length > 0 && (
        <>
          <p style={{ fontSize: 13, color: "var(--slate)", marginBottom: 14 }}>
            {colegios.length} {colegios.length === 1 ? "colegio entregado" : "colegios entregados"}. Los datos, los pagos y las facturas
            siguen guardados.
          </p>
          <div className="grid-cards">
            {colegios.map((c) => (
              <div className="card colegio-card" key={c.id}>
                <Link to={`/colegios/${c.id}`} style={{ textDecoration: "none", color: "inherit" }}>
                  <h3>{c.nombre}</h3>
                  <div className="meta">Entregado el {formatFecha(c.fechaEntregaReal)}</div>
                  <div className="meta">
                    {c.cantidadCuotas} cuotas de ${Number(c.montoCuota).toLocaleString("es-AR")}
                    {c.montoSena > 0 && <> + seña ${Number(c.montoSena).toLocaleString("es-AR")}</>}
                  </div>
                </Link>
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <Link to={`/colegios/${c.id}`} className="btn btn-outline btn-sm">Ver</Link>
                  <button className="btn btn-ghost btn-sm" onClick={() => handleReactivar(c)}>Reactivar</button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
