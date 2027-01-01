# Sitio institucional IFAI

- Página: https://poxmax.github.io/IFAI-/
- Panel del dueño: https://poxmax.github.io/IFAI-/admin/ (no aparece en ningún menú)

GitHub Pages aloja la página. Supabase guarda noticias, libros, estudiantes y la cuenta del dueño.

## Puesta en marcha (una sola vez)

Sigue el orden: la página nueva necesita que Supabase ya esté listo.

### 1. Crear las tablas

1. Entra a https://supabase.com/dashboard y abre el proyecto **IFAI**.
2. Menú izquierdo: **SQL Editor** > **New query**.
3. Pega todo el contenido de `supabase/migrations/20261231000001_esquema_y_seguridad.sql` y pulsa **Run**.
4. Abre otra consulta, pega `supabase/migrations/20261231000002_carreras_y_catalogo.sql` y pulsa **Run**. Haz lo mismo con `20270101000003_solicitudes.sql`.
   Debe mostrar medicina 4, derecho 4, odontologia 3, enfermeria 1.

Si el editor avisa de que la consulta es «destructiva», es por los `revoke` y el `delete` internos. El proyecto está vacío, así que puedes confirmar.

### 2. Crear la función «biblioteca»

1. **Edge Functions** > **Deploy a new function** > **Via Editor**.
2. Nombre exacto: `biblioteca`.
3. Borra el ejemplo, pega todo `supabase/functions/biblioteca/index.ts` y pulsa **Deploy function**.

No hay que copiar ninguna clave: Supabase se las da a la función.

### 3. Crear la cuenta del dueño

1. **Authentication** > **Users** > **Add user** > **Create new user**. Escribe su correo y una contraseña larga, y marca **Auto Confirm User**.
2. En **SQL Editor**, ejecuta esto con su correo:

   ```sql
   insert into public.admin_users (user_id)
   select id from auth.users where email = 'CORREO-DEL-DUENO';
   ```

   Debe responder que se insertó 1 fila.
3. En **Authentication** > **Sign In / Providers**, desactiva **Allow new users to sign up**.
   Aunque alguien se registrara no tendría permisos, pero así ni siquiera puede crear una cuenta.

### 4. Registrar estudiantes

Lo habitual es aceptar las solicitudes en `/admin/` > **Solicitudes**: llegan de los formularios de cada carrera. Para cargar una lista:

En **SQL Editor**, una línea por estudiante:

```sql
insert into public.students (email, career_id)
select v.email, c.id
from (values
  ('estudiante1@correo.com', 'medicina'),
  ('estudiante2@correo.com', 'derecho')
) as v (email, carrera)
join public.careers c on c.slug = v.carrera
on conflict (email) do update set career_id = excluded.career_id;
```

Carreras: `psicologia`, `medicina`, `economia`, `derecho`, `esfm`, `ingenieria`, `enfermeria`, `odontologia`.

Para dar de baja a alguien: **Table Editor** > `students` > cambia `active` a `false`.

### 5. Configurar GitHub

En https://github.com/poxmax/IFAI- :

1. Copia de seguridad: en la página principal, abre el selector **main**, escribe `respaldo` y elige **Create branch respaldo from main**.
2. **Settings** > **Secrets and variables** > **Actions** > pestaña **Variables** > **New repository variable**. Crea dos:
   - `SUPABASE_URL`: la URL del proyecto.
   - `SUPABASE_PUBLISHABLE_KEY`: la clave que empieza con `sb_publishable_`.
3. **Settings** > **Pages** > **Source**: elige **GitHub Actions**.

### 6. Subir los archivos

1. En la rama `main`: **Add file** > **Upload files**.
2. Arrastra **todo el contenido** de esta carpeta, incluida la carpeta `.github`, y confirma.
3. En la pestaña **Actions**, espera a que «Publicar en GitHub Pages» quede en verde.

Si subes `.env.local` por error, bórralo: el arrastre desde la web no respeta `.gitignore`.

### 7. Comprobar en la web publicada

- «Recién quiero inscribirme»: no aparece la Biblioteca.
- Un correo registrado: se ven solo los libros de su carrera, y se abren.
- Un correo inventado: acceso denegado.
- `/admin/` con la cuenta del dueño: crea una noticia, publícala y mírala en la página.

## Uso diario

| Quién | Dónde | Qué puede hacer |
|---|---|---|
| Dueño | `/admin/` | Crear, editar, publicar y eliminar noticias y libros, ordenar los libros, y aceptar o eliminar solicitudes de inscripción |
| Desarrollador | Supabase y GitHub | Estudiantes, carreras, cuentas, diseño y textos |

Cada cambio en `main` se publica solo. Los textos provisionales de «Nosotros» están en `index.html`; busca `provisional`.

## Probar en tu equipo

Copia `.env.example` como `.env.local`, complétalo y ejecuta en PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/probar-local.ps1
```

## Límites que conviene conocer

- **El correo no demuestra identidad.** Quien conozca el correo de un estudiante inscrito puede ver los libros de su carrera. Evitarlo exige un código por correo o una contraseña.
- **Los 12 libros iniciales son enlaces públicos de Google Drive.** La página solo los entrega a la carrera correcta, pero quien reciba el enlace puede reenviarlo. Para protegerlos: en `/admin/`, edita el libro, sube el PDF (queda privado, con enlaces de 10 minutos) y después quita el acceso público en Drive.
- **Plan gratuito de Supabase:** hasta 50 MB por archivo y 1 GB en total. El proyecto se pausa tras cerca de una semana sin actividad; se reactiva desde el panel de Supabase.
- **Freno de intentos:** tras 30 correos no registrados en 10 minutos desde una misma conexión, esa conexión espera. Dificulta adivinar correos, pero no lo impide del todo.

## Estructura

```
index.html                      Página (diseño original)
admin/index.html                Panel del dueño
assets/js/ifai-sitio.js         Entrada, biblioteca y noticias
assets/js/admin.js              Lógica del panel
supabase/migrations/            Tablas, permisos, almacenamiento y catálogo
supabase/functions/biblioteca/  Comprueba correo y carrera y entrega los libros
.github/workflows/publicar.yml  Publicación en GitHub Pages
```

Tabla adicional: `private.access_attempts` guarda un resumen de la IP de los intentos fallidos durante 24 horas. Solo sirve para el freno de intentos.
