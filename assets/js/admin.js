// IFAI · Panel del dueño: noticias, libros y solicitudes de inscripción.
// Ocultar el panel no es la protección: las reglas RLS de Supabase rechazan
// cualquier cambio de una cuenta que no esté en admin_users.
(() => {
  const $ = id => document.getElementById(id);
  const config = window.IFAI_CONFIG || {};
  const MB = 1024 * 1024;
  const PESADO = 'El PDF pesa más de 50 MB, el máximo del plan gratuito. Súbelo a Google Drive y pega aquí abajo su enlace.';
  const IMAGENES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

  if (!window.supabase || !config.url || !config.key) {
    $('acceso-aviso').textContent = 'El panel no está configurado o no hay conexión a internet.';
    $('acceso-form').querySelector('button').disabled = true;
    return;
  }
  // La sesión termina al cerrar la pestaña.
  const bd = supabase.createClient(config.url, config.key, {
    auth: { storage: sessionStorage, detectSessionInUrl: false },
  });

  let carreras = [];
  let libros = [];
  let editando = null; // fila que se edita, o null si es nueva

  // ── Utilidades ──

  const crear = (etiqueta, clase, texto) => {
    const el = document.createElement(etiqueta);
    if (clase) el.className = clase;
    if (texto) el.textContent = texto;
    return el;
  };

  function avisar(texto, error = false) {
    $('aviso').textContent = texto;
    $('aviso').classList.toggle('error', error);
  }

  function explicar(e) {
    const t = String(e?.message || e);
    if (/row-level security|permission denied|jwt expired/i.test(t)) return 'Tu sesión terminó o esta cuenta no tiene permiso. Vuelve a iniciar sesión.';
    if (/fetch|network/i.test(t)) return 'No hay conexión. Revisa tu internet e inténtalo de nuevo.';
    if (/exceeded the maximum/i.test(t)) return 'El archivo supera el tamaño permitido.';
    return t;
  }

  // Devuelve los datos o lanza el error de Supabase.
  async function exigir(consulta) {
    const { data, error } = await consulta;
    if (error) throw error;
    return data;
  }

  // Modificar o borrar sin permiso no da error en la base de datos: devuelve cero filas.
  async function exigirFila(consulta) {
    const filas = await exigir(consulta);
    if (!filas.length) throw new Error('No se aplicó el cambio: el elemento ya no existe o la cuenta no tiene permiso.');
    return filas[0];
  }

  // Ejecuta una acción con los botones bloqueados para evitar dobles envíos.
  async function hacer(accion, contenedor) {
    const botones = [...contenedor.querySelectorAll('button')].filter(b => !b.disabled);
    botones.forEach(b => { b.disabled = true; });
    avisar('Guardando…');
    try {
      avisar(await accion());
    } catch (e) {
      console.error(e);
      avisar(explicar(e), true);
    } finally {
      botones.forEach(b => { b.disabled = false; });
    }
  }

  function confirmar(texto, accion = 'Eliminar') {
    const d = $('confirmar');
    $('confirmar-si').textContent = accion;
    $('confirmar-texto').textContent = texto;
    d.returnValue = 'no';
    d.showModal();
    return new Promise(r => d.addEventListener('close', () => r(d.returnValue === 'si'), { once: true }));
  }

  // ── Archivos ──

  async function subir(deposito, archivo, extension, tipo) {
    const ruta = `${crypto.randomUUID()}.${extension}`; // nunca se usa el nombre original
    await exigir(bd.storage.from(deposito).upload(ruta, archivo, { contentType: tipo }));
    return ruta;
  }

  // Acepta las formas habituales de un enlace a un archivo de Drive y devuelve la que guarda la base de datos.
  function enlaceDrive(t) {
    let u = null;
    try { u = new URL(t); } catch { /* no es una dirección */ }
    const deDrive = u?.protocol === 'https:' && u.hostname === 'drive.google.com';
    if (deDrive && /\/folders\//.test(u.pathname)) throw new Error('Ese enlace es de una carpeta. Copia el enlace del libro, no el de la carpeta.');
    const id = deDrive && (u.pathname.match(/\/file(?:\/u\/\d+)?\/d\/([\w-]+)/)?.[1] || u.searchParams.get('id'));
    if (!id || !/^[\w-]+$/.test(id)) throw new Error('El enlace no es de un archivo de Google Drive. Debe empezar con https://drive.google.com/file/d/');
    const clave = u.searchParams.get('resourcekey');
    return `https://drive.google.com/file/d/${id}/view${clave ? `?resourcekey=${encodeURIComponent(clave)}` : ''}`;
  }

  // Devuelve una advertencia si el archivo no se pudo borrar, para que no quede huérfano sin saberlo.
  async function borrar(deposito, ruta) {
    if (!ruta) return '';
    for (let intento = 0; intento < 2; intento++) {
      const { data, error } = await bd.storage.from(deposito).remove([ruta]);
      if (!error && data.length) return '';
    }
    return ` Atención: no se pudo borrar el archivo anterior (${deposito}/${ruta}); avisa al desarrollador.`;
  }

  // Sube el archivo nuevo, guarda la fila y solo entonces borra el anterior.
  // Si guardar falla, retira el archivo recién subido.
  async function guardarConArchivo({ tabla, deposito, columna, fila, archivo, extension, tipo, quitar }) {
    const anterior = editando?.[columna];
    let nuevo = null;
    if (archivo) {
      nuevo = await subir(deposito, archivo, extension, tipo);
      fila[columna] = nuevo;
    } else if (quitar) {
      fila[columna] = null;
    }
    try {
      await exigirFila(editando
        ? bd.from(tabla).update(fila).eq('id', editando.id).select('id')
        : bd.from(tabla).insert(fila).select('id'));
    } catch (e) {
      await borrar(deposito, nuevo);
      throw e;
    }
    return nuevo || quitar ? borrar(deposito, anterior) : '';
  }

  // ── Listas ──

  // publicado: true, false, o null si el elemento no se publica.
  function elemento(titulo, detalle, publicado, acciones) {
    const li = crear('li', 'elemento');
    const info = crear('div');
    const linea = crear('p');
    if (publicado !== null) linea.append(crear('span', publicado ? 'estado si' : 'estado', publicado ? 'Publicado' : 'Sin publicar'));
    linea.append(detalle);
    info.append(crear('b', '', titulo), linea);
    const botones = crear('div', 'acciones');
    for (const a of acciones) {
      const b = crear('button', a.clase || 'boton', a.texto);
      b.type = 'button';
      b.disabled = !!a.inactivo;
      b.setAttribute('aria-label', `${a.nombre || a.texto}: ${titulo}`);
      b.addEventListener('click', a.al);
      botones.append(b);
    }
    li.append(info, botones);
    return li;
  }

  const alternar = (tabla, fila, recargar) => ({
    texto: fila.published ? 'Despublicar' : 'Publicar',
    al: () => hacer(async () => {
      await exigirFila(bd.from(tabla).update({ published: !fila.published }).eq('id', fila.id).select('id'));
      await recargar();
      return fila.published ? 'Ya no está publicado.' : 'Publicado.';
    }, $('panel')),
  });

  const eliminar = (tabla, fila, deposito, ruta, recargar) => ({
    texto: 'Eliminar',
    clase: 'boton peligro',
    al: async () => {
      if (!await confirmar(`¿Eliminar «${fila.title}»? Esta acción no se puede deshacer.`)) return;
      hacer(async () => {
        await exigirFila(bd.from(tabla).delete().eq('id', fila.id).select('id'));
        const advertencia = await borrar(deposito, ruta);
        if (editando?.id === fila.id) cerrarFormularios();
        await recargar();
        return 'Eliminado.' + advertencia;
      }, $('panel'));
    },
  });

  async function cargarNoticias() {
    const filas = await exigir(bd.from('news').select('*').order('published_at', { ascending: false }).order('created_at', { ascending: false }));
    $('noticias-lista').replaceChildren(...filas.map(n => elemento(
      n.title, n.published_at.split('-').reverse().join('/'), n.published, [
        { texto: 'Editar', al: () => editarNoticia(n) },
        alternar('news', n, cargarNoticias),
        eliminar('news', n, 'noticias', n.image_path, cargarNoticias),
      ])));
    if (!filas.length) $('noticias-lista').append(crear('li', 'vacio', 'Todavía no hay noticias.'));
  }

  async function cargarLibros() {
    libros = await exigir(bd.from('books').select('*').order('sort_order').order('title'));
    $('libros-lista').replaceChildren(...carreras.map(c => {
      const suyos = libros.filter(l => l.career_id === c.id);
      const grupo = crear('div', 'grupo');
      const lista = crear('ul', 'lista');
      const mover = (i, d) => ({
        texto: d < 0 ? '↑' : '↓',
        nombre: d < 0 ? 'Subir' : 'Bajar',
        clase: 'boton flecha',
        inactivo: !suyos[i + d],
        al: () => hacer(async () => {
          const ids = suyos.map(l => l.id);
          [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
          await exigir(bd.rpc('ordenar_libros', { p_carrera: c.id, p_ids: ids }));
          await cargarLibros();
          return 'Orden guardado.';
        }, $('panel')),
      });
      lista.append(...suyos.map((l, i) => elemento(
        l.title, `${c.name} · ${l.storage_path ? 'PDF' : 'Google Drive'}`, l.published, [
          mover(i, -1), mover(i, 1),
          { texto: 'Editar', al: () => editarLibro(l) },
          alternar('books', l, cargarLibros),
          eliminar('books', l, 'libros', l.storage_path, cargarLibros),
        ])));
      if (!suyos.length) lista.append(crear('li', 'vacio', 'Todavía no hay libros.'));
      const agregar = crear('button', 'boton principal', '+ Agregar libro');
      agregar.type = 'button';
      agregar.setAttribute('aria-label', `Agregar libro a ${c.name}`);
      agregar.addEventListener('click', () => editarLibro(null, c));
      const titulo = crear('div', 'titulo');
      titulo.append(crear('h2', '', `${c.name} (${suyos.length})`), agregar);
      grupo.id = `libros-${c.id}`;
      grupo.append(titulo, lista);
      return grupo;
    }));
  }

  // ── Solicitudes ──

  async function aceptar(s, carrera) {
    const llamar = cambiar => exigir(bd.rpc('aceptar_solicitud', { p_id: s.id, p_cambiar: cambiar }));
    let r = null;
    await hacer(async () => {
      r = await llamar(false);
      if (r.estado === 'confirmar') return '';
      await cargarSolicitudes();
      return r.estado === 'ok' ? `${s.email} ya puede entrar a la biblioteca de ${carrera}.` : 'Esa solicitud ya no existe.';
    }, $('panel'));
    if (r?.estado !== 'confirmar') return;
    const motivo = r.activo ? `ya es estudiante de ${r.carrera}` : 'es de un estudiante desactivado';
    if (!await confirmar(`El correo ${s.email} ${motivo}. ¿Darle acceso a ${carrera}? Solo verá los libros de ${carrera}.`, 'Dar acceso')) return;
    hacer(async () => {
      await llamar(true);
      await cargarSolicitudes();
      return `${s.email} ahora es estudiante de ${carrera}.`;
    }, $('panel'));
  }

  async function rechazar(s) {
    if (!await confirmar(`¿Eliminar la solicitud de ${s.name}? Esta acción no se puede deshacer.`)) return;
    hacer(async () => {
      await exigirFila(bd.from('applications').delete().eq('id', s.id).select('id'));
      await cargarSolicitudes();
      return 'Solicitud eliminada.';
    }, $('panel'));
  }

  async function cargarSolicitudes() {
    const filas = await exigir(bd.from('applications').select('*').order('created_at', { ascending: false }));
    $('solicitudes-total').textContent = filas.length ? `(${filas.length})` : '';
    $('solicitudes-lista').replaceChildren(...carreras.map(c => {
      const suyas = filas.filter(s => s.career_id === c.id);
      const grupo = crear('div', 'grupo');
      const lista = crear('ul', 'lista');
      lista.append(...suyas.map(s => elemento(
        s.name, `${s.email} · ${new Date(s.created_at).toLocaleDateString('es-BO')}`, null, [
          { texto: 'Aceptar', clase: 'boton principal', al: () => aceptar(s, c.name) },
          { texto: 'Eliminar', clase: 'boton peligro', al: () => rechazar(s) },
        ])));
      if (!suyas.length) lista.append(crear('li', 'vacio', 'Sin solicitudes.'));
      grupo.append(crear('h2', '', `${c.name} (${suyas.length})`), lista);
      return grupo;
    }));
  }

  // ── Formularios ──

  function cerrarFormularios() {
    editando = null;
    for (const f of [$('noticia-form'), $('libro-form')]) { f.reset(); f.hidden = true; }
  }

  function abrirFormulario(form, titulo, fila, campos) {
    cerrarFormularios();
    avisar('');
    editando = fila;
    form.querySelector('h2').textContent = titulo;
    if (fila) {
      for (const c of campos) form.elements[c].value = fila[c];
      form.elements.published.checked = fila.published;
    }
    form.hidden = false;
    form.scrollIntoView({ block: 'start' });
    form.elements.title.focus({ preventScroll: true });
  }

  function editarNoticia(n) {
    const form = $('noticia-form');
    abrirFormulario(form, n ? 'Editar noticia' : 'Nueva noticia', n, ['title', 'summary', 'content', 'published_at']);
    if (!n) form.elements.published_at.value = new Date().toLocaleDateString('sv'); // AAAA-MM-DD local
    const actual = form.querySelector('.imagen-actual');
    actual.hidden = !n?.image_path;
    if (n?.image_path) actual.querySelector('img').src = bd.storage.from('noticias').getPublicUrl(n.image_path).data.publicUrl;
  }

  // l: libro que se edita, o null para agregar uno a la carrera indicada.
  function editarLibro(l, carrera) {
    const form = $('libro-form');
    abrirFormulario(form, l ? 'Editar libro' : `Agregar libro a ${carrera.name}`, l, ['title', 'description', 'career_id']);
    $('libro-carrera').hidden = !l;
    if (!l) {
      form.elements.career_id.value = carrera.id;
      form.elements.published.checked = true;
    }
    form.elements.enlace.value = l?.external_url || '';
    $('libro-pesado').textContent = '';
    $('libro-archivo-nota').textContent = !l ? 'Basta con uno de los dos: el PDF o el enlace.' : l.storage_path
      ? 'Ya tiene un PDF. Elige otro o pega un enlace solo si quieres reemplazarlo.'
      : 'Usa un enlace de Google Drive. Si eliges un PDF, lo reemplazará.';
  }

  const texto = (form, campo) => form.elements[campo].value.trim();

  $('noticia-form').addEventListener('submit', e => {
    e.preventDefault();
    const form = e.currentTarget;
    hacer(async () => {
      const archivo = form.elements.archivo.files[0];
      if (archivo && !IMAGENES[archivo.type]) throw new Error('La imagen debe ser JPG, PNG o WebP.');
      if (archivo && archivo.size > 5 * MB) throw new Error('La imagen supera los 5 MB.');
      if (!texto(form, 'title')) throw new Error('Escribe un título.');
      const advertencia = await guardarConArchivo({
        tabla: 'news', deposito: 'noticias', columna: 'image_path',
        archivo, extension: IMAGENES[archivo?.type], tipo: archivo?.type,
        quitar: form.elements.quitar.checked,
        fila: {
          title: texto(form, 'title'), summary: texto(form, 'summary'), content: texto(form, 'content'),
          published_at: form.elements.published_at.value, published: form.elements.published.checked,
        },
      });
      cerrarFormularios();
      await cargarNoticias();
      return 'Noticia guardada.' + advertencia;
    }, $('panel'));
  });

  $('libro-form').addEventListener('submit', e => {
    e.preventDefault();
    const form = e.currentTarget;
    hacer(async () => {
      const archivo = form.elements.archivo.files[0];
      if (archivo) {
        if (archivo.size > 50 * MB) throw new Error(PESADO);
        if (await archivo.slice(0, 5).text() !== '%PDF-') throw new Error('El archivo elegido no es un PDF válido.');
      }
      if (!texto(form, 'title')) throw new Error('Escribe un título.');
      const fila = {
        title: texto(form, 'title'), description: texto(form, 'description'),
        career_id: form.elements.career_id.value, published: form.elements.published.checked,
      };
      if (editando?.career_id !== fila.career_id) { // nuevo en la carrera: va al final
        fila.sort_order = 1 + Math.max(0, ...libros.filter(l => l.career_id === fila.career_id).map(l => l.sort_order));
      }
      const pegado = texto(form, 'enlace');
      const enlaceNuevo = pegado && pegado !== editando?.external_url ? enlaceDrive(pegado) : '';
      if (archivo && enlaceNuevo) throw new Error('Elige solo uno: el PDF o el enlace de Google Drive.');
      if (!archivo && !pegado && !editando?.storage_path) throw new Error('Elige un PDF o pega el enlace de Google Drive.');
      if (archivo) fila.external_url = null;
      if (enlaceNuevo) fila.external_url = enlaceNuevo;
      const advertencia = await guardarConArchivo({
        tabla: 'books', deposito: 'libros', columna: 'storage_path',
        archivo, extension: 'pdf', tipo: 'application/pdf', fila, quitar: !!enlaceNuevo,
      });
      cerrarFormularios();
      await cargarLibros();
      $(`libros-${fila.career_id}`).scrollIntoView({ block: 'start' });
      return 'Libro guardado.' + advertencia;
    }, $('panel'));
  });

  $('libro-form').elements.archivo.addEventListener('change', e => {
    const pesado = e.target.files[0]?.size > 50 * MB;
    $('libro-pesado').textContent = pesado ? PESADO : '';
    if (pesado) e.target.value = ''; // así basta con pegar el enlace
  });
  $('noticia-nueva').addEventListener('click', () => editarNoticia(null));
  $('solicitudes-actualizar').addEventListener('click', () => hacer(async () => {
    await cargarSolicitudes();
    return 'Lista actualizada.';
  }, $('panel')));
  document.querySelectorAll('[data-cancelar]').forEach(b => b.addEventListener('click', () => { cerrarFormularios(); avisar(''); }));
  document.querySelectorAll('[data-apartado]').forEach(b => b.addEventListener('click', () => {
    cerrarFormularios();
    avisar('');
    document.querySelectorAll('[data-apartado]').forEach(x => {
      x.setAttribute('aria-pressed', x === b);
      $(x.dataset.apartado).hidden = x !== b;
    });
  }));

  // ── Sesión ──

  function mostrarAcceso(motivo = '') {
    cerrarFormularios();
    $('noticias-lista').replaceChildren();
    $('libros-lista').replaceChildren();
    $('solicitudes-lista').replaceChildren();
    $('solicitudes-total').textContent = '';
    $('panel').hidden = true;
    $('acceso').hidden = false;
    $('acceso-aviso').textContent = motivo;
  }

  async function entrar(usuario) {
    const filas = await exigir(bd.from('admin_users').select('role').eq('user_id', usuario.id));
    if (!filas.length) {
      await bd.auth.signOut();
      return mostrarAcceso('Esta cuenta no tiene permiso de administración.');
    }
    carreras = await exigir(bd.from('careers').select('id,name').order('name'));
    const selector = $('libro-form').elements.career_id;
    selector.replaceChildren(new Option('Elige una carrera', ''), ...carreras.map(c => new Option(c.name, c.id)));
    await Promise.all([cargarNoticias(), cargarLibros(), cargarSolicitudes()]);
    avisar('');
    $('acceso').hidden = true;
    $('panel').hidden = false;
  }

  $('acceso-form').addEventListener('submit', async e => {
    e.preventDefault();
    const boton = e.currentTarget.querySelector('button');
    boton.disabled = true;
    $('acceso-aviso').textContent = '';
    try {
      const { data, error } = await bd.auth.signInWithPassword({ email: $('acceso-correo').value.trim(), password: $('acceso-clave').value });
      if (error) throw error.code === 'invalid_credentials' ? new Error('Correo o contraseña incorrectos.') : error;
      await entrar(data.user);
    } catch (err) {
      $('acceso-aviso').textContent = explicar(err);
    } finally {
      $('acceso-clave').value = '';
      boton.disabled = false;
    }
  });

  $('salir').addEventListener('click', async () => {
    await bd.auth.signOut({ scope: 'local' });
    mostrarAcceso();
  });
  bd.auth.onAuthStateChange(evento => {
    if (evento === 'SIGNED_OUT' && !$('panel').hidden) mostrarAcceso('Tu sesión terminó. Vuelve a ingresar.');
  });

  bd.auth.getUser().then(({ data }) => data.user && entrar(data.user)).catch(e => mostrarAcceso(explicar(e)));
})();
