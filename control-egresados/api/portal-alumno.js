import { MercadoPagoConfig, Preference } from "mercadopago";
import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

function getDb() {
  if (getApps().length === 0) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
    if (!raw) {
      throw new Error("FIREBASE_SERVICE_ACCOUNT_KEY no está definida");
    }
    const parsed = JSON.parse(raw);
    initializeApp({ credential: cert(parsed) });
  }
  return getFirestore();
}

const APP_URL = "https://www.jbc-egresados.com.ar";

// Argentina es UTC-3 todo el año. Calculamos "hoy" en su huso horario, no
// en UTC del servidor, para que el corte de vencimiento no se adelante de
// noche (bug real: desde ~21hs Argentina, UTC ya era el día siguiente).
function hoyEnArgentina() {
  const ahora = new Date();
  const argentina = new Date(ahora.getTime() - 3 * 60 * 60 * 1000);
  return argentina.toISOString().slice(0, 10);
}

function esCuotaVencida(cuota) {
  if (cuota.estado === "pagada" || !cuota.fechaVencimiento) return false;
  const hoy = hoyEnArgentina();
  return cuota.fechaVencimiento < hoy;
}

function montoConRecargo(cuota, colegio) {
  if (!esCuotaVencida(cuota)) return cuota.monto;
  const recargo = colegio?.recargoPorcentaje || 0;
  return Math.round(cuota.monto * (1 + recargo / 100));
}

export default async function handler(req, res) {
  try {
    const db = getDb();

    // GET: busca alumnos por teléfono (WhatsApp) o por nombre/apellido.
    if (req.method === "GET") {
      const tel = String(req.query.dni || req.query.tel || "").trim();
      const q = String(req.query.q || "").trim().toLowerCase();

      if (!tel && !q) {
        res.status(400).json({ error: "Ingresá tu DNI, un teléfono o un nombre" });
        return;
      }

      let alumnosDocs = [];

      if (tel) {
        const soloDigitos = tel.replace(/\D/g, "");
        const todosSnap = await db.collection("alumnos").get();
        alumnosDocs = todosSnap.docs.filter((d) => {
          const data = d.data();
          const telefono = (data.telefono || "").replace(/\D/g, "");
          const dni = String(data.dni || "").replace(/\D/g, "");
          // DNI: coincidencia exacta. Teléfono: coincidencia parcial (con o sin 0/15).
          const coincideDni = dni.length > 0 && dni === soloDigitos;
          const coincideTel = telefono.length > 0 && soloDigitos.length >= 6 && telefono.includes(soloDigitos);
          return coincideDni || coincideTel;
        });
      } else {
        // No hay búsqueda de texto parcial en Firestore, así que traemos
        // todos los alumnos y filtramos acá (la cantidad es chica).
        const todosSnap = await db.collection("alumnos").get();
        alumnosDocs = todosSnap.docs.filter((d) => {
          const a = d.data();
          const nombreCompleto = `${a.nombre || ""} ${a.apellido || ""}`.toLowerCase();
          return nombreCompleto.includes(q);
        });
      }

      // Los colegios entregados ya no aparecen en el portal.
      const entregadosSnap = await db.collection("colegios").where("entregado", "==", true).get();
      const colegiosEntregados = new Set(entregadosSnap.docs.map((d) => d.id));
      alumnosDocs = alumnosDocs.filter((d) => !colegiosEntregados.has(d.data().colegioId));

      if (alumnosDocs.length === 0) {
        res.status(404).json({
          error: tel
            ? "No encontramos ningún alumno con ese DNI o teléfono"
            : "No encontramos ningún alumno con ese nombre",
        });
        return;
      }
      if (alumnosDocs.length > 8) {
        res.status(400).json({ error: "Hay muchos resultados, escribí el nombre y apellido completos" });
        return;
      }

      const resultados = [];
      for (const alumnoDoc of alumnosDocs) {
        const alumno = { id: alumnoDoc.id, ...alumnoDoc.data() };
        const colegioSnap = await db.collection("colegios").doc(alumno.colegioId).get();
        const colegio = colegioSnap.exists ? { id: colegioSnap.id, ...colegioSnap.data() } : null;
        const cuotasSnap = await db
          .collection("cuotas")
          .where("alumnoId", "==", alumno.id)
          .get();

        // Un extra repartido no aparece como cuota propia: queda sumado
        // dentro del monto de las cuotas que afectó. Armamos un mapa para
        // poder avisar en cada cuota si tiene alguno incluido.
        const extrasPorCuota = {};
        (alumno.extras || []).forEach((ex) => {
          (ex.cuotasAfectadas || []).forEach((ca) => {
            if (!extrasPorCuota[ca.id]) extrasPorCuota[ca.id] = [];
            extrasPorCuota[ca.id].push({ descripcion: ex.descripcion, monto: ca.montoAgregado });
          });
        });

        const cuotas = cuotasSnap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (a.numero || 0) - (b.numero || 0))
          .map((c) => ({
            id: c.id,
            numero: c.numero,
            esSena: c.esSena,
            esExtra: c.esExtra,
            descripcion: c.descripcion || "",
            estado: c.estado,
            monto: montoConRecargo(c, colegio),
            vencida: esCuotaVencida(c),
            fechaVencimiento: c.fechaVencimiento || "",
            tieneCupon: Boolean(c.mpInitPoint),
            extrasIncluidos: extrasPorCuota[c.id] || [],
          }));

        // Resumen de todos los extras del alumno (los repartidos entre
        // cuotas + los que quedaron como cobro aparte), para mostrar debajo
        // de su nombre en el portal.
        const nombresExtrasRepartidos = (alumno.extras || []).map((ex) => ex.descripcion);
        const nombresExtrasAparte = cuotasSnap.docs
          .map((d) => d.data())
          .filter((c) => c.esExtra)
          .map((c) => c.descripcion);
        const extrasResumen = [...nombresExtrasRepartidos, ...nombresExtrasAparte];

        resultados.push({
          alumno: {
            id: alumno.id,
            nombre: alumno.nombre,
            apellido: alumno.apellido,
            apodo: alumno.apodo || "",
            prendaSuperior: alumno.prendaSuperior || "",
            prendaAbrigo: alumno.prendaAbrigo || "",
            extrasResumen,
          },
          colegio: colegio ? { id: colegio.id, nombre: colegio.nombre } : null,
          cuotas,
        });
      }

      res.status(200).json({ resultados });
      return;
    }

    // POST: genera (o reutiliza) el cupón de pago de una cuota puntual.
    // Solo validamos que la cuota sea realmente de ese alumno (el alumnoId
    // ya salió de una búsqueda legítima por DNI, teléfono o nombre).
    if (req.method === "POST") {
      const { alumnoId, cuotaId } = req.body;
      if (!alumnoId || !cuotaId) {
        res.status(400).json({ error: "Faltan datos" });
        return;
      }

      const alumnoSnap = await db.collection("alumnos").doc(alumnoId).get();
      if (!alumnoSnap.exists) {
        res.status(404).json({ error: "Alumno no encontrado" });
        return;
      }
      const alumno = alumnoSnap.data();

      const cuotaRef = db.collection("cuotas").doc(cuotaId);
      const cuotaSnap = await cuotaRef.get();
      if (!cuotaSnap.exists || cuotaSnap.data().alumnoId !== alumnoId) {
        res.status(404).json({ error: "Cuota no encontrada" });
        return;
      }
      const cuota = cuotaSnap.data();

      if (cuota.estado === "pagada") {
        res.status(400).json({ error: "Esta cuota ya está pagada" });
        return;
      }

      if (cuota.mpInitPoint) {
        res.status(200).json({ initPoint: cuota.mpInitPoint });
        return;
      }

      const colegioSnap = await db.collection("colegios").doc(alumno.colegioId).get();
      const colegio = colegioSnap.exists ? colegioSnap.data() : {};
      if (colegio.entregado) {
        res.status(404).json({ error: "Alumno no encontrado" });
        return;
      }
      const monto = montoConRecargo(cuota, colegio);
      const detalle = cuota.esExtra
        ? cuota.descripcion
        : cuota.esSena
        ? "Seña"
        : `Cuota ${cuota.numero} / ${colegio.cantidadCuotas}`;

      if (!process.env.MP_ACCESS_TOKEN) {
        res.status(500).json({ error: "Falta configurar Mercado Pago" });
        return;
      }

      const client = new MercadoPagoConfig({ accessToken: process.env.MP_ACCESS_TOKEN });
      const preference = new Preference(client);
      const backUrl = `${APP_URL}/pago-realizado`;

      const result = await preference.create({
        body: {
          items: [
            {
              title: `JBC Egresados - ${colegio.nombre} - ${alumno.apellido} ${alumno.nombre} - ${detalle}`,
              quantity: 1,
              unit_price: Number(monto),
              currency_id: "ARS",
            },
          ],
          external_reference: cuotaId,
          back_urls: { success: backUrl, pending: backUrl, failure: backUrl },
          auto_return: "approved",
          notification_url: `${APP_URL}/api/webhook-mp`,
        },
      });

      await cuotaRef.update({
        mpPreferenceId: result.id,
        mpInitPoint: result.init_point,
      });

      res.status(200).json({ initPoint: result.init_point });
      return;
    }

    res.status(405).json({ error: "Método no permitido" });
  } catch (err) {
    console.error("Error en portal-alumno:", err);
    res.status(500).json({ error: "No se pudo procesar la consulta" });
  }
}
