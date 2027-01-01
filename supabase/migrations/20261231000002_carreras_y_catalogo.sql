-- IFAI · 2 de 2 · Carreras reales del sitio y catálogo inicial de libros.
-- Ejecutar una sola vez, después del archivo 1.

begin;

-- Las 8 carreras que ya figuran en «Oferta académica».
insert into public.careers (name, slug) values
  ('Psicología',        'psicologia'),
  ('Medicina',          'medicina'),
  ('Economía',          'economia'),
  ('Derecho',           'derecho'),
  ('ESFM · La Normal',  'esfm'),
  ('Ingeniería',        'ingenieria'),
  ('Enfermería',        'enfermeria'),
  ('Odontología',       'odontologia');

-- Materiales oficiales iniciales: enlaces originales de Google Drive.
insert into public.books (career_id, title, description, external_url, sort_order, published)
select c.id, v.title, v.description, v.url, v.pos, true
from (values
  ('medicina', 1, 'Anatomía',       'Texto guía preuniversitario de Medicina, 10.ª edición.',
   'https://drive.google.com/file/d/1fmNUj4oBUqgGSNs7v4HUkubUeuZnbVeP/view?usp=sharing'),
  ('medicina', 2, 'Biología',       'Texto guía preuniversitario de Medicina, 10.ª edición.',
   'https://drive.google.com/file/d/17ovTwGl6NHlcApw4pF13uIhbaAmDIfjs/view?usp=sharing'),
  ('medicina', 3, 'Soporte básico', 'Texto guía preuniversitario de Medicina, 10.ª edición.',
   'https://drive.google.com/file/d/1NDD0ebwoNajm0MWpSP6CN9R01IZBKB-N/view?usp=sharing'),
  ('medicina', 4, 'Lenguaje',       'Texto guía preuniversitario de Medicina, 10.ª edición.',
   'https://drive.google.com/file/d/113DAXxtiX4PwU25HO9wC0wQTizVrqaFe/view?usp=drive_link'),

  ('derecho', 1, 'Introducción al Derecho',  'Material de la carrera de Derecho.',
   'https://drive.google.com/file/d/1zJSJ6dSglPA03Ol3XrrE7I2MuQaq4zYf/view?usp=sharing'),
  ('derecho', 2, 'Lenguaje',                 'Material de la carrera de Derecho.',
   'https://drive.google.com/file/d/1l93mu9dXbWkLx_k2cZaF46vunL6Illkw/view?usp=sharing'),
  ('derecho', 3, 'Lógica y razonamiento',    'Material de la carrera de Derecho.',
   'https://drive.google.com/file/d/16FVYe3u_cDwwnNwAGN0njdCtp74dNiFC/view?usp=sharing'),
  ('derecho', 4, 'Orientación universitaria', 'Material de la carrera de Derecho.',
   'https://drive.google.com/file/d/1PzEmfhd2ODp3No8j4aqWrR4Hw9DVmV-K/view?usp=sharing'),

  ('enfermeria', 1, 'Enfermería', 'Material de la carrera de Enfermería.',
   'https://drive.google.com/file/d/1OgHuU6fR9gJoO0TLGBqeKlTWGJr4__wS/view?usp=sharing'),

  ('odontologia', 1, 'Biología',       'Material de la carrera de Odontología.',
   'https://drive.google.com/file/d/1WK08Ou6NPL742IsNU48_ZhL1IkMU5nSg/view?usp=sharing'),
  ('odontologia', 2, 'Anatomía',       'Material de la carrera de Odontología.',
   'https://drive.google.com/file/d/1IclVU9RXD3b8mKH1OzL7e8R8HZraW2Up/view?usp=sharing'),
  ('odontologia', 3, 'Soporte básico', 'Material de la carrera de Odontología.',
   'https://drive.google.com/file/d/11-zfL9PlCAQEvyc-cw8_UO77vKZGBbMP/view?usp=sharing')
) as v (slug, pos, title, description, url)
join public.careers c on c.slug = v.slug;

commit;

-- Comprobación: debe mostrar medicina 4, derecho 4, enfermeria 1, odontologia 3.
select c.slug as carrera, count(b.id) as libros
from public.careers c left join public.books b on b.career_id = c.id
group by c.slug order by libros desc, carrera;
