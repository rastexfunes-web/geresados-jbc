import { useEffect, useRef, useState } from "react";

// Botón desplegable: items = [{ label, onClick, disabled, hidden }]
export default function MenuBoton({ label, items, className = "btn btn-outline" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const cerrar = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", cerrar);
    return () => document.removeEventListener("mousedown", cerrar);
  }, [open]);

  return (
    <div className="menu-boton" ref={ref}>
      <button className={className} onClick={() => setOpen((o) => !o)}>{label} ▾</button>
      {open && (
        <div className="menu-boton-lista">
          {items.filter((i) => !i.hidden).map((i) => (
            <button
              key={i.label}
              className="menu-boton-item"
              disabled={i.disabled}
              onClick={() => { setOpen(false); i.onClick(); }}
            >
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
