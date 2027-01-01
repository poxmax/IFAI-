// IFAI · Función «biblioteca» (Supabase Edge Function).
//
// Es la única puerta a los libros. Recibe el correo, y la base de datos decide la carrera:
// el navegador nunca la envía. Cada petición se vuelve a comprobar desde cero.
//
// Las claves privadas las aporta Supabase al entorno; aquí no se escribe ninguna.
// Funciona con «Verify JWT» activado (comprobado con la clave sb_publishable_).
import { createClient } from "npm:@supabase/supabase-js@2";

const ORIGENES = ["https://poxmax.github.io", "http://localhost:8080"];
const VIGENCIA_SEGUNDOS = 600;

const claves = Deno.env.get("SUPABASE_SECRET_KEYS");
const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  (claves ? JSON.parse(claves)["default"] : undefined) ??
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const ESTADO_HTTP: Record<string, number> = {
  ok: 200,
  no_registrado: 403,
  sin_carrera: 403,
  no_autorizado: 403,
  demasiados_intentos: 429,
};

Deno.serve(async (req: Request) => {
  const origen = req.headers.get("origin") ?? "";
  const cabeceras = {
    "Access-Control-Allow-Origin": ORIGENES.includes(origen) ? origen : ORIGENES[0],
    "Access-Control-Allow-Headers": "apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "Vary": "Origin",
  };
  const responder = (cuerpo: unknown, status = 200) =>
    new Response(JSON.stringify(cuerpo), { status, headers: cabeceras });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cabeceras });
  if (req.method !== "POST") return responder({ estado: "metodo_no_permitido" }, 405);

  let datos;
  try {
    datos = await req.json();
  } catch {
    return responder({ estado: "peticion_invalida" }, 400);
  }

  const correo = datos?.correo;
  const libro = datos?.libro;
  const abrir = datos?.accion === "abrir";
  const correoValido = typeof correo === "string" && correo.length <= 254 &&
    /^\s*[^\s@]+@[^\s@]+\s*$/.test(correo);
  const libroValido = typeof libro === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(libro);
  if (!correoValido || (abrir ? !libroValido : datos?.accion !== "listar")) {
    return responder({ estado: "peticion_invalida" }, 400);
  }

  const ip = req.headers.get("cf-connecting-ip") ??
    (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();

  try {
    const { data, error } = abrir
      ? await supabase.rpc("biblioteca_abrir", { p_correo: correo, p_ip: ip, p_libro: libro })
      : await supabase.rpc("biblioteca_listar", { p_correo: correo, p_ip: ip });
    if (error) throw error;
    if (data.estado !== "ok" || !abrir) return responder(data, ESTADO_HTTP[data.estado] ?? 500);

    if (data.external_url) {
      const id = data.external_url.match(/\/file\/d\/([^/]+)/)[1];
      return responder({
        estado: "ok",
        ver: data.external_url,
        descargar: `https://drive.google.com/uc?export=download&id=${id}`,
      });
    }

    const almacen = supabase.storage.from("libros");
    const nombre = data.titulo.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "libro";
    const [ver, descargar] = await Promise.all([
      almacen.createSignedUrl(data.storage_path, VIGENCIA_SEGUNDOS),
      almacen.createSignedUrl(data.storage_path, VIGENCIA_SEGUNDOS, { download: `${nombre}.pdf` }),
    ]);
    if (ver.error || descargar.error) throw ver.error ?? descargar.error;
    return responder({ estado: "ok", ver: ver.data.signedUrl, descargar: descargar.data.signedUrl });
  } catch (e) {
    console.error("biblioteca:", e instanceof Error ? e.message : e);
    return responder({ estado: "error" }, 500);
  }
});
