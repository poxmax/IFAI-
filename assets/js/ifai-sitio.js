// IFAI · Entrada obligatoria, Biblioteca digital y Noticias.
// La elección y el correo viven solo en memoria: cada visita o recarga vuelve a preguntar.
// Ocultar secciones aquí es comodidad visual; quien protege los libros es el servidor.
window.IFAI = (() => {
  const config = window.IFAI_CONFIG || {};
  const $ = id => document.getElementById(id);
  const WHATSAPP = 'https://wa.me/59172477933';

  let modo = null; // null | 'nuevo' | 'estudiante'
  let correo = '';
  let consulta = 0; // descarta respuestas de una consulta que el usuario ya abandonó

  const crear = (etiqueta, clase, texto) => {
    const el = document.createElement(etiqueta);
    if (clase) el.className = clase;
    if (texto) el.textContent = texto;
    return el;
  };

  // ── Comunicación con Supabase ──

  async function pedir(ruta, opciones = {}) {
    if (!config.url || !config.key) throw new Error('Falta assets/js/config.js');
    const control = new AbortController();
    const limite = setTimeout(() => control.abort(), 20000);
    try {
      const r = await fetch(config.url + ruta, {
        ...opciones,
        cache: 'no-store',
        signal: control.signal,
        headers: { apikey: config.key, ...opciones.headers },
      });
      return { ok: r.ok, datos: await r.json() };
    } finally {
      clearTimeout(limite);
    }
  }

  async function biblioteca(cuerpo) {
    try {
      const { datos } = await pedir('/functions/v1/biblioteca', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(cuerpo),
      });
      return datos && datos.estado ? datos : { estado: 'error' };
    } catch (e) {
      console.error('Biblioteca:', e);
      return { estado: 'error' };
    }
  }

  // ── Pantalla de selección ──

  const MENSAJES = {
    no_registrado: 'Este correo no figura como inscrito en el IFAI. Revisa que esté bien escrito o verifica tus datos con la institución.',
    sin_carrera: 'Tu correo está registrado, pero todavía no tiene una carrera asignada. Comunícate con la institución para corregir tu registro.',
    demasiados_intentos: 'Se hicieron demasiadas consultas seguidas. Espera unos minutos y vuelve a intentarlo.',
    peticion_invalida: 'Escribe un correo electrónico válido.',
    error: 'No pudimos comprobar tu correo en este momento. Revisa tu conexión e inténtalo de nuevo.',
  };

  const entrada = $('entrada');
  const formulario = $('entrada-form');

  function mensaje(estado) {
    const caja = $('entrada-mensaje');
    caja.replaceChildren();
    caja.hidden = !estado;
    if (!estado) return;
    caja.append(crear('p', '', MENSAJES[estado] || MENSAJES.error));
    if (estado === 'no_registrado' || estado === 'sin_carrera') {
      const enlace = crear('a', 'section-link', 'Consultar por WhatsApp ↗');
      enlace.href = WHATSAPP;
      enlace.target = '_blank';
      enlace.rel = 'noopener noreferrer';
      caja.append(enlace);
    }
  }

  function ocupado(si) {
    const boton = $('entrada-continuar');
    boton.disabled = si;
    boton.setAttribute('aria-busy', si);
    boton.firstElementChild.textContent = si ? 'Comprobando…' : 'Continuar';
  }

  function paso(estudiante) {
    consulta++;
    ocupado(false);
    mensaje(null);
    $('entrada-opciones').hidden = estudiante;
    formulario.hidden = !estudiante;
    (estudiante ? $('entrada-correo') : $('entrada-titulo')).focus();
  }

  function aplicarModo(nuevo) {
    modo = nuevo;
    entrada.hidden = modo !== null;
    $('top').inert = modo === null;
    document.documentElement.classList.toggle('sin-elegir', modo === null);
    document.querySelectorAll('[data-solo-estudiante]').forEach(el => { el.hidden = modo !== 'estudiante'; });
  }

  function reabrir() {
    correo = '';
    formulario.reset();
    pintarLibros({ carrera: '', libros: [] });
    aplicarModo(null);
    history.replaceState(null, '', location.pathname);
    paso(false);
  }

  $('entrada-nuevo').addEventListener('click', () => {
    aplicarModo('nuevo');
    api.mostrar();
  });
  $('entrada-inscrito').addEventListener('click', () => paso(true));
  $('entrada-volver').addEventListener('click', () => paso(false));
  $('biblioteca-salir').addEventListener('click', () => { reabrir(); api.mostrar(); });

  formulario.addEventListener('submit', async e => {
    e.preventDefault();
    const actual = ++consulta;
    const escrito = $('entrada-correo').value.trim();
    mensaje(null);
    ocupado(true);
    const r = await biblioteca({ accion: 'listar', correo: escrito });
    if (actual !== consulta) return;
    ocupado(false);
    if (r.estado !== 'ok') return mensaje(r.estado);
    correo = escrito;
    pintarLibros(r);
    aplicarModo('estudiante');
    history.replaceState(null, '', '#biblioteca');
    api.mostrar();
  });

  // La tarjeta aparece cuando termina el telón original.
  const telon = document.querySelector('.intro');
  const mostrarTarjeta = () => {
    if (!$('entrada-tarjeta').hidden) return;
    $('entrada-tarjeta').hidden = false;
    $('entrada-titulo').focus();
  };
  if (matchMedia('(prefers-reduced-motion:reduce)').matches) mostrarTarjeta();
  telon.addEventListener('animationend', e => { if (e.target === telon) mostrarTarjeta(); });
  setTimeout(mostrarTarjeta, 4000); // respaldo si el navegador no avisa del final

  // Volver con «Atrás» desde otro sitio es una visita nueva.
  addEventListener('pageshow', e => { if (e.persisted) location.reload(); });

  // ── Biblioteca ──

  function pintarLibros({ carrera, libros }) {
    $('biblioteca-carrera').textContent = carrera;
    $('biblioteca-aviso').textContent = '';
    $('biblioteca-vacia').hidden = libros.length > 0;
    $('biblioteca-libros').replaceChildren(...libros.map((libro, i) => {
      const tarjeta = crear('article', 'service-item libro');
      const acciones = crear('div', 'libro-acciones');
      for (const [tipo, texto] of [['ver', 'Abrir'], ['descargar', 'Descargar']]) {
        const boton = crear('button', 'section-link', texto);
        boton.type = 'button';
        boton.setAttribute('aria-label', `${texto} ${libro.titulo}`);
        boton.addEventListener('click', () => abrir(libro, tipo, boton));
        acciones.append(boton);
      }
      tarjeta.append(
        crear('span', '', String(i + 1).padStart(2, '0')),
        crear('b', '', libro.titulo),
        crear('small', '', libro.descripcion),
        acciones,
      );
      return tarjeta;
    }));
  }

  async function abrir(libro, tipo, boton) {
    const aviso = $('biblioteca-aviso');
    aviso.textContent = '';
    // La pestaña se abre antes de esperar: así los móviles no la bloquean.
    const pestana = window.open('', '_blank');
    boton.disabled = true;
    const r = await biblioteca({ accion: 'abrir', correo, libro: libro.id });
    boton.disabled = false;
    if (r.estado !== 'ok') {
      if (pestana) pestana.close();
      aviso.textContent = r.estado === 'no_autorizado'
        ? 'Este material ya no está disponible para tu carrera.'
        : r.estado === 'error' ? 'No pudimos abrir el material. Inténtalo de nuevo.' : MENSAJES[r.estado];
      return;
    }
    if (pestana) {
      pestana.opener = null;
      pestana.location.replace(r[tipo]);
      return;
    }
    const enlace = crear('a', 'section-link', `Tu navegador bloqueó la ventana. Toca aquí para abrir «${libro.titulo}» ↗`);
    enlace.href = r[tipo];
    enlace.target = '_blank';
    enlace.rel = 'noopener noreferrer';
    aviso.append(enlace);
  }

  async function actualizarLibros() {
    const de = correo;
    const r = await biblioteca({ accion: 'listar', correo: de });
    if (modo !== 'estudiante' || correo !== de) return;
    if (r.estado === 'ok') pintarLibros(r);
    else if (r.estado === 'no_registrado' || r.estado === 'sin_carrera') {
      reabrir();
      api.mostrar();
    }
  }

  // ── Noticias ──

  const fecha = texto => {
    const [a, m, d] = texto.split('-').map(Number);
    return new Date(a, m - 1, d).toLocaleDateString('es-BO', { day: 'numeric', month: 'long', year: 'numeric' });
  };

  function imagen(noticia, clase) {
    const img = crear('img', clase);
    img.src = `${config.url}/storage/v1/object/public/noticias/${encodeURIComponent(noticia.image_path)}`;
    img.alt = '';
    img.loading = 'lazy';
    return img;
  }

  function leerNoticia(n) {
    $('noticia-fecha').textContent = fecha(n.published_at);
    $('noticia-titulo').textContent = n.title;
    const cuerpo = $('noticia-cuerpo');
    cuerpo.replaceChildren();
    if (n.image_path) cuerpo.append(imagen(n));
    cuerpo.append(crear('p', '', n.content || n.summary));
    $('noticia-dialogo').showModal();
    $('noticia-dialogo').scrollTop = 0;
  }
  $('noticia-cerrar').addEventListener('click', () => $('noticia-dialogo').close());
  $('noticia-dialogo').addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.close(); });

  const sinNoticias = $('noticias-nota').textContent;

  async function cargarNoticias() {
    const nota = $('noticias-nota');
    const lista = $('noticias-lista');
    try {
      const { ok, datos } = await pedir('/rest/v1/news?select=id,title,summary,content,image_path,published_at' +
        '&published=is.true&order=published_at.desc,created_at.desc&limit=30');
      if (!ok) throw new Error(datos.message);
      nota.textContent = datos.length ? 'Avisos oficiales de IFAI.' : sinNoticias;
      lista.replaceChildren(...datos.map(n => {
        const tarjeta = crear('button', 'service-item noticia');
        tarjeta.type = 'button';
        if (n.image_path) tarjeta.append(imagen(n, 'noticia-imagen'));
        tarjeta.append(crear('span', '', fecha(n.published_at)), crear('b', '', n.title), crear('small', '', n.summary), crear('i', '', '↗'));
        tarjeta.addEventListener('click', () => leerNoticia(n));
        return tarjeta;
      }));
    } catch (e) {
      console.error('Noticias:', e);
      if (!lista.children.length) nota.textContent = 'No pudimos cargar las noticias en este momento. Inténtalo más tarde.';
    }
  }

  // ── Conexión con la navegación de index.html ──

  let recienIngresado = false;
  document.addEventListener('ifai:vista', e => {
    if (e.detail === 'noticias') cargarNoticias();
    if (e.detail === 'biblioteca') {
      if (recienIngresado) actualizarLibros();
      recienIngresado = true;
    }
  });

  // Guarda la solicitud del formulario de carrera y devuelve el texto para el visitante.
  // Nunca falla: WhatsApp se abre igual aunque no se pueda guardar.
  async function solicitar(nombre, correoSolicitud, carrera) {
    try {
      const { ok, datos } = await pedir('/rest/v1/rpc/solicitar_inscripcion', {
        method: 'POST',
        keepalive: true, // termina de enviarse aunque el móvil pase a WhatsApp
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ p_nombre: nombre, p_correo: correoSolicitud, p_carrera: carrera }),
      });
      if (!ok || datos !== 'ok') throw new Error(ok ? datos : datos.message);
      return 'IFAI registró tus datos.';
    } catch (e) {
      console.error('Solicitud:', e);
      return 'No pudimos registrar tus datos en la página: envía el mensaje de WhatsApp para que IFAI los reciba.';
    }
  }

  const api = {
    solicitar,
    mostrar() {}, // la asigna la navegación
    permite: id => id !== 'biblioteca' || modo === 'estudiante',
    // Traduce el hash pedido al destino permitido. Vacío = todavía no eligió.
    destino(hash) {
      if (!modo) return '';
      if (hash === '#acceso') {
        if (modo === 'estudiante') return '#biblioteca';
        reabrir();
        return '';
      }
      if (hash === '#servicios') hash = '#biblioteca';
      return api.permite(hash.slice(1)) ? hash : '#hero';
    },
  };

  aplicarModo(null);
  return api;
})();
