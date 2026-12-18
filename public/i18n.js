// English / Spanish for the shop board and the update page.
// English is the source text: every string in the pages is its own key, so a string with no Spanish entry simply shows in English.
// The language is remembered per browser (localStorage "lang"). Open any page with ?lang=es or ?lang=en to set it, which is handy for a TV.
(function () {
  'use strict';
  const q = new URLSearchParams(location.search).get('lang');
  let saved = ''; try { saved = localStorage.getItem('lang') || ''; } catch { /* storage blocked */ }
  if (q === 'es' || q === 'en') { saved = q; try { localStorage.setItem('lang', q); } catch { /* storage blocked: the choice lasts for this page only */ } }
  const lang = saved === 'es' ? 'es' : 'en';

  const ES = {
    // ---- shared ----
    'RUSH': 'URGENTE', 'OVERDUE': 'ATRASADO', 'Normal': 'Normal', 'Yes': 'Sí', 'No': 'No',
    'Cannot reach the server': 'No hay conexión con el servidor',
    'Production Board': 'Tablero de producción',

    // ---- update page: sign-in and header ----
    'Shop board': 'Tablero del taller', 'Enter the shop PIN': 'Ingresa el PIN del taller', 'Sign in': 'Iniciar sesión', 'Wrong PIN': 'PIN incorrecto',
    'Update production': 'Actualizar producción', 'Job #': 'Trabajo #', 'Filter by job number': 'Filtrar por número de trabajo',
    'Search job, WO, PM, crew, stage…': 'Buscar trabajo, OT, PM, cuadrilla, etapa…', 'Search shipped jobs…': 'Buscar trabajos enviados…', 'Search': 'Buscar',
    '+ New': '+ Nuevo', 'Tools': 'Herramientas', "Can't reach the server – retrying…": 'Sin conexión con el servidor – reintentando…',
    'Settings': 'Configuración', 'Print labels (jobs shown below)': 'Imprimir etiquetas (trabajos de abajo)', 'Download CSV': 'Descargar CSV',
    'Open TV view': 'Abrir vista de TV', 'Sign out': 'Cerrar sesión',
    'The PIN was changed. Please sign in again.': 'Se cambió el PIN. Vuelve a iniciar sesión.',

    // ---- update page: how to use (keys h:*) ----
    'How to use this page': 'Cómo usar esta página',
    'h:u1': 'Busca el trabajo (por número de trabajo, orden de trabajo, PM o cuadrilla).',
    'h:u2': 'Cuando un trabajo termina su etapa actual, toca <b>Avanzar ▶</b>. La TV se actualiza en uno o dos segundos. Un trabajo necesita fecha de entrega para salir de <b>Solicitud</b>.',
    'h:u3': 'Abre <b>Editar</b> para subir la hoja de construcción, armar la <b>lista de material</b> y marcar el material conforme llega.',
    'h:u4': 'Marca <b>Requiere pruebas NETA</b> en los trabajos que las necesitan (en la TV aparece una etiqueta NETA). Esos trabajos pasan por una etapa de <b>Pruebas NETA</b> entre Control de calidad y Listo para enviar, y la columna de Pruebas NETA aparece en la TV mientras algún trabajo las necesite. Marca <b>Pruebas NETA completas</b> cuando las pase: un trabajo NETA no puede pasar de Pruebas NETA hasta entonces. Los trabajos sin la casilla se saltan esa etapa.',
    'h:u5': 'Los trabajos enviados a obra salen del tablero y pasan a la pestaña <b>Catálogo</b>.',
    'h:u6': 'Usa <b>Editar</b> para cambiar la cantidad terminada, las horas, la cuadrilla, la fecha de entrega y el texto de <b>Siguiente paso</b> que se ve en la TV.',
    'h:u7': '¿Esperando material? Toca <b>Poner en espera</b> y escribe el motivo en <b>Siguiente paso</b>.',
    'h:u8': '<b>Etiqueta</b> imprime una etiqueta con código QR. Al escanearla con una tableta se abre ese trabajo aquí.',

    // ---- update page: job cards ----
    'unassigned': 'sin asignar', 'due {d}': 'entrega {d}', 'no date': 'sin fecha', ' · Next: {t}': ' · Siguiente: {t}', 'PM {p}': 'PM {p}',
    'Material {a}/{b}': 'Material {a}/{b}', 'HOLD · ': 'EN ESPERA · ',
    '◀ Back': '◀ Atrás', 'Advance ▶ {s}': 'Avanzar ▶ {s}', 'Advance': 'Avanzar', 'Release hold': 'Quitar de espera', 'Put on hold': 'Poner en espera', 'Edit': 'Editar', 'Label': 'Etiqueta',
    'Set a delivery date first': 'Primero pon una fecha de entrega',
    'NETA testing is not complete. Tick “NETA testing complete” on this job first.': 'Las pruebas NETA no están completas. Primero marca “Pruebas NETA completas” en este trabajo.',
    'Mark {x} as shipped to site? It will leave the board and move to the Catalog.': '¿Marcar {x} como enviado a obra? Saldrá del tablero y pasará al Catálogo.',
    'No matching orders. Clear the Job # or search box.': 'No hay órdenes que coincidan. Borra el N.º de trabajo o el cuadro de búsqueda.',
    'No active work orders. Tap “+ New” to add one.': 'No hay órdenes de trabajo activas. Toca “+ Nuevo” para agregar una.',
    'Active jobs': 'Trabajos activos', 'Catalog (shipped)': 'Catálogo (enviados)',
    'Shipped {d} · {q} pcs': 'Enviado {d} · {q} pzas', 'Open': 'Abrir', 'Reopen': 'Reabrir', 'Put it back on the board': 'Devolverlo al tablero',
    'Put {x} back on the board in {s}?': '¿Devolver {x} al tablero en la etapa “{s}”?', 'Moved back to the board': 'Se devolvió al tablero',
    'Nothing in the catalog matches.': 'Nada en el catálogo coincide.', 'Nothing has been shipped to site yet. Shipped jobs appear here.': 'Todavía no se ha enviado nada a obra. Los trabajos enviados aparecen aquí.',

    // ---- update page: job form ----
    'New work order': 'Nueva orden de trabajo', 'Edit {x}': 'Editar {x}',
    'Job number *': 'Número de trabajo *', 'Work order #': 'Núm. de orden de trabajo', 'Project manager': 'Gerente de proyecto', 'Assembly *': 'Ensamble *',
    'Qty ordered *': 'Cant. pedida *', 'Qty complete': 'Cant. terminada', 'Stage': 'Etapa', 'Requires NETA testing': 'Requiere pruebas NETA', 'NETA testing complete': 'Pruebas NETA completas',
    'Required delivery (needed to leave Request)': 'Entrega requerida (necesaria para salir de Solicitud)', 'Assigned crew': 'Cuadrilla asignada',
    'Budget hours': 'Horas presupuestadas', 'Actual hours': 'Horas reales', 'Priority': 'Prioridad', 'On hold / awaiting material': 'En espera / pendiente de material',
    'Next step (shown on TV)': 'Siguiente paso (se ve en la TV)', 'Notes (private, not shown on TV)': 'Notas (privadas, no se ven en la TV)',
    'this is required': 'es obligatorio', 'must be at least {n}': 'debe ser al menos {n}', 'Please fix “{f}”: {m}': 'Corrige “{f}”: {m}', 'Saved': 'Guardado', 'Saved. Now add the build sheet and materials below.': 'Guardado. Ahora agrega abajo la hoja de construcción y los materiales.',
    'Deleted': 'Eliminado', 'Delete {x} ({i}) permanently? This cannot be undone.\n\nTo just remove it from the board, use Advance to {s} instead.': '¿Eliminar {x} ({i}) de forma permanente? No se puede deshacer.\n\nPara solo quitarlo del tablero, usa Avanzar para pasarlo a “{s}”.',
    'Save the job first, then add the build sheet and material list here.': 'Primero guarda el trabajo; luego agrega aquí la hoja de construcción y la lista de material.',
    'Save': 'Guardar', 'Close': 'Cerrar', 'Delete order': 'Eliminar orden',

    // ---- update page: files and materials ----
    'Build sheet and other files': 'Hoja de construcción y otros archivos', 'Choose a file': 'Elegir un archivo', 'Upload file': 'Subir archivo', 'Uploading…': 'Subiendo…',
    'Download': 'Descargar', 'Remove file': 'Eliminar archivo', 'Remove {n}': 'Quitar {n}', 'Remove {n}?': '¿Eliminar {n}?',
    'No files yet. Upload the build sheet and any drawings or other material here.': 'Aún no hay archivos. Sube aquí la hoja de construcción y los planos u otros documentos.',
    'Choose a file first': 'Primero elige un archivo', 'That file is over 25 MB': 'Ese archivo pesa más de 25 MB', 'Upload failed': 'No se pudo subir el archivo', 'Uploaded': 'Subido',
    'Material checklist': 'Lista de material', '· {a} of {b} received': '· Recibidos: {a} de {b}', 'Received: {n}': 'Recibido: {n}', 'Remove': 'Quitar',
    'Mark everything received': 'Marcar todo como recibido',
    'No materials yet. Add them below': 'Aún no hay materiales. Agrégalos abajo', ', or read them from the build sheet.': ', o léelos de la hoja de construcción.', '.': '.',
    'Material (size, spec, part no.)': 'Material (tamaño, especificación, núm. de parte)', 'Material': 'Material', 'Qty': 'Cant.', 'Quantity': 'Cantidad', 'Add': 'Agregar',
    'Add several at once': 'Agregar varios a la vez', 'Add all': 'Agregar todo',
    'One per line. Put the quantity after a |, e.g.\n3/4in EMT conduit, 10 ft | 40\nStrut straps | 80': 'Uno por línea. Pon la cantidad después de un |, p. ej.\nTubo EMT de 3/4 pulg, 10 pies | 40\nAbrazaderas para strut | 80',
    'Type the material first': 'Primero escribe el material', 'Type at least one line': 'Escribe al menos una línea', '{n} added': 'Agregados: {n}',
    'Which build sheet': 'Cuál hoja de construcción', 'Read the material list from the build sheet': 'Leer la lista de material de la hoja de construcción',
    'Claude reads the PDF and suggests a list. It can miss or misread items, so check it against the build sheet before adding it. The PDF is sent to Anthropic to be read.': 'Claude lee el PDF y sugiere una lista. Puede omitir o leer mal algunos artículos, así que compárala con la hoja de construcción antes de agregarla. El PDF se envía a Anthropic para leerlo.',
    'Reading… this can take up to a minute': 'Leyendo… puede tardar hasta un minuto',
    'No materials were found in that PDF. Type the list in instead.': 'No se encontró material en ese PDF. Escribe la lista a mano.',
    'Include {n}': 'Incluir {n}', 'Add checked items to the checklist': 'Agregar los marcados a la lista', 'Discard': 'Descartar', '{n} materials added': 'Materiales agregados: {n}',
    'Suggested from the build sheet ({n} items). Fix or untick anything that is wrong, then add them.': 'Sugerido de la hoja de construcción (artículos: {n}). Corrige o desmarca lo que esté mal y luego agrégalos.',

    // ---- update page: settings ----
    'Company / board name (shown on the TV)': 'Nombre de la empresa / tablero (se ve en la TV)', 'TV: seconds per page when a column is full': 'TV: segundos por página cuando una columna está llena',
    'Turn cards amber this many days before due': 'Tarjetas en ámbar: días antes de la entrega',
    'Stages, in workflow order': 'Etapas, en el orden del flujo de trabajo',
    'Renaming a stage renames it on every job. Tick the stages where work is actively being done: those cards show cyan on the TV. The final stage is where jobs leave the board and go to the Catalog. Adding or removing stages is done by IT.': 'Al cambiar el nombre de una etapa, cambia en todos los trabajos. Marca las etapas donde se está trabajando activamente: esas tarjetas se ven en cian en la TV. La última etapa es donde los trabajos salen del tablero y pasan al Catálogo. Agregar o quitar etapas lo hace TI.',
    'Save settings': 'Guardar configuración', 'Settings saved': 'Configuración guardada', 'Change the shop PIN': 'Cambiar el PIN del taller',
    'Everyone signed in on another tablet will be asked to sign in again with the new PIN. 6 or more characters.': 'A todos los que tengan sesión en otra tableta se les pedirá iniciar sesión con el PIN nuevo. 6 caracteres o más.',
    'New PIN': 'PIN nuevo', 'Type it again': 'Escríbelo otra vez', 'Change PIN': 'Cambiar PIN',
    'Use 6 to 64 letters, numbers or symbols, with no spaces.': 'Usa de 6 a 64 letras, números o símbolos, sin espacios.', 'The two PINs do not match.': 'Los dos PIN no coinciden.',
    'PIN changed. Other tablets will ask for the new PIN.': 'PIN cambiado. Las otras tabletas pedirán el PIN nuevo.',
    'System': 'Sistema', 'The web address, HTTPS, the data disk, backups and the TV access key are controlled by IT.': 'La dirección web, HTTPS, el disco de datos, las copias de seguridad y la clave de acceso de la TV las controla TI.',
    'Stage {n} name': 'Nombre de la etapa {n}', 'Optional: only jobs ticked “Requires NETA testing”': 'Opcional: solo los trabajos con “Requiere pruebas NETA”',
    ' In production': ' En producción', 'Final stage: jobs leave the board and go to the Catalog': 'Última etapa: los trabajos salen del tablero y pasan al Catálogo',
    'none yet': 'ninguna aún', 'on': 'sí', 'off (IT can turn it on)': 'no (TI puede activarlo)', 'yes': 'sí', 'no': 'no', 'no (still the one IT set)': 'no (sigue siendo el de TI)',
    'Jobs in the database: {n}': 'Trabajos en la base de datos: {n}', 'Files stored: {n} (kept on the server disk next to the database)': 'Archivos guardados: {n} (en el disco del servidor, junto a la base de datos)',
    'Reading material lists from build sheets: {v}': 'Lectura de listas de material desde hojas de construcción: {v}', 'Last backup: {v}': 'Última copia de seguridad: {v}',
    'Screens connected right now (TVs and tablets): {n}': 'Pantallas conectadas ahora (TV y tabletas): {n}', 'TV address protected by an access key: {v}': 'Dirección de la TV protegida con clave de acceso: {v}',
    'PIN changed on this page: {v}': 'PIN cambiado en esta página: {v}',

    // ---- employees and calendar ----
    'Calendar': 'Calendario', 'Assigned to': 'Asignado a', 'Unassigned': 'Sin asignar', '{n} (not on the list)': '{n} (no está en la lista)',
    'Add the employee names in Tools → Settings to fill this list.': 'Agrega los nombres de los empleados en Herramientas → Configuración para llenar esta lista.',
    'Employees': 'Empleados', 'Employee names': 'Nombres de los empleados',
    'One name per line. These names fill the “Assigned to” dropdown on every job and the Calendar filter. Removing a name here does not change jobs already assigned to that person.': 'Un nombre por línea. Estos nombres llenan la lista “Asignado a” de cada trabajo y el filtro del Calendario. Quitar un nombre aquí no cambia los trabajos que ya tiene asignados esa persona.',
    '◀ Previous': '◀ Mes anterior', 'This month': 'Este mes', 'Next month ▶': 'Mes siguiente ▶', 'Show jobs assigned to': 'Mostrar trabajos asignados a', 'Everyone': 'Todos',
    '{n} due this month': '{n} con entrega este mes', 'Drag a job to another day to reschedule it, or click it to pick a date and a person.': 'Arrastra un trabajo a otro día para reprogramarlo, o tócalo para elegir fecha y persona.',
    'Moved {x} to {d}': 'Se movió {x} a {d}', 'Delivery date': 'Fecha de entrega', 'Save schedule': 'Guardar programación', 'Open full job': 'Abrir trabajo completo', 'Nothing changed': 'No hubo cambios', 'Schedule saved': 'Programación guardada',
    '⚠ {p} has {n} jobs due this day': '⚠ {p} tiene {n} trabajos con entrega este día', 'Workload this month': 'Carga de trabajo del mes', '{p} has {n} day(s) with {l} or more jobs due': '{p} tiene {n} día(s) con {l} o más trabajos con entrega', 'Needs a person · {n}': 'Falta asignar · {n}',
    'Calendar: warn when one person has this many jobs due the same day': 'Calendario: avisar cuando una persona tenga tantos trabajos con entrega el mismo día', 'Show fewer': 'Mostrar menos', '+{n} more': '+{n} más',
    'List view': 'Vista de lista', 'Month view': 'Vista de mes', 'Nothing is due this month.': 'No hay entregas este mes.', 'Overdue, due before this month': 'Atrasados, con entrega antes de este mes', 'No delivery date yet': 'Aún sin fecha de entrega',

    'Clear all data': 'Borrar todos los datos', 'Type CLEAR ALL to confirm': 'Escribe CLEAR ALL (en inglés y en mayúsculas) para confirmar', 'Also clear the employee list': 'Borrar también la lista de empleados',
    'Deletes every job, its material list and its uploaded files so you can start from an empty board, for example to test with your own work. Settings, stage names and the PIN are kept. A copy of the database is saved on the server first, but uploaded files are removed for good. This cannot be undone from this page.': 'Elimina todos los trabajos, sus listas de material y sus archivos subidos para que empieces con un tablero vacío, por ejemplo para probar con tu propio trabajo. Se conservan la configuración, los nombres de las etapas y el PIN. Primero se guarda una copia de la base de datos en el servidor, pero los archivos subidos se eliminan para siempre. No se puede deshacer desde esta página.',
    'Delete ALL jobs, materials and files? This cannot be undone.': '¿Eliminar TODOS los trabajos, materiales y archivos? No se puede deshacer.', 'All data cleared. Jobs removed: {n}': 'Se borraron todos los datos. Trabajos eliminados: {n}',

    // ---- QR labels ----
    'Nothing to print': 'No hay nada que imprimir', 'Qty {q}': 'Cant. {q}', ' · Due {d}': ' · Entrega {d}', 'Scan to update': 'Escanea para actualizar',
    'Work order {w} was not found': 'No se encontró la orden de trabajo {w}',

    // ---- TV board ----
    'Production dashboard': 'Panel de producción', 'Connecting': 'Conectando', 'Live': 'En vivo', 'Updates delayed': 'Con retraso', 'Reconnecting': 'Reconectando',
    'Active': 'Activos', 'In production': 'En producción', 'Ready to ship': 'Por enviar', 'Overdue': 'Atrasados', 'On hold': 'En espera',
    'On schedule': 'A tiempo', 'Due within 2 days': 'Entrega en 2 días o menos', 'On hold / awaiting material': 'En espera / pendiente de material',
    'Due today': 'Entrega hoy', 'Due within {n} day': 'Entrega en {n} día o menos', 'Due within {n} days': 'Entrega en {n} días o menos', 'Shipped to site in the last 7 days: {n}': 'Enviados a obra en los últimos 7 días: {n}',
    'OVERDUE {n}d': 'ATRASADO {n}d', '{a} / {b} h': '{a} / {b} h', ' · OVER': ' · EXCEDIDO', '✓ Material {a}/{b}': '✓ Material {a}/{b}', '▢ Material {a}/{b}': '▢ Material {a}/{b}',
    'Due TODAY': 'Entrega HOY', 'Due {d}': 'Entrega {d}', '⏸ ON HOLD': '⏸ EN ESPERA', 'Next: {t}': 'Siguiente: {t}',
    'page {i}/{n} · {t} jobs': 'pág. {i}/{n} · {t}', '⚠ Unknown stage': '⚠ Etapa desconocida',
    'This board needs its access key.\nCheck the address on this TV includes ?key=…': 'Este tablero necesita su clave de acceso.\nRevisa que la dirección de esta TV incluya ?key=…',
    '⚠ NO CONNECTION TO SERVER — THIS SCREEN MAY BE OUT OF DATE (last update {t})': '⚠ SIN CONEXIÓN — LA PANTALLA PUEDE ESTAR DESACTUALIZADA (últ. act. {t})',
    'Andrew Electric – Shop Board': 'Andrew Electric – Tablero del taller',
  };
  // The ten standard stage names. A stage the shop has renamed is shown exactly as they typed it.
  const STAGE_ES = {
    'Request': 'Solicitud', 'Material Procurement': 'Compra de material', 'Kitting Storage': 'Almacén de kits', 'Kitting': 'Armado de kits', 'Assembly': 'Ensamble',
    'Labeling': 'Etiquetado', 'QA/QC': 'Control de calidad', 'NETA Testing': 'Pruebas NETA', 'Ready to Ship': 'Listo para enviar', 'Shipped to Site': 'Enviado a obra',
  };
  // Messages the server sends, shown in Spanish. Anything not listed shows in English.
  const ERR_ES = {
    'Wrong PIN': 'PIN incorrecto', 'Too many wrong PINs. Wait a minute and try again.': 'Demasiados PIN incorrectos. Espera un minuto e inténtalo de nuevo.',
    'Order not found': 'No se encontró la orden', 'File not found': 'No se encontró el archivo', 'Not found': 'No encontrado', 'Server error': 'Error del servidor',
    'Request too large': 'La solicitud es demasiado grande', 'Invalid JSON': 'JSON no válido', 'Nothing to update': 'No hay nada que actualizar',
    'Job number and assembly are required': 'El número de trabajo y el ensamble son obligatorios',
    'Set a delivery date first (a job needs one once it leaves Request)': 'Primero pon una fecha de entrega (un trabajo la necesita al salir de Solicitud)',
    'Delivery date must look like YYYY-MM-DD': 'La fecha de entrega debe tener el formato AAAA-MM-DD', 'Unknown stage': 'Etapa desconocida',
    'Choose a PIN other than 1234': 'Elige un PIN distinto de 1234', 'The new PIN must be 6 to 64 letters, numbers or symbols, with no spaces': 'El PIN nuevo debe tener de 6 a 64 letras, números o símbolos, sin espacios',
    'Board name must be 1 to 60 characters': 'El nombre del tablero debe tener de 1 a 60 caracteres', 'Each stage name must be 1 to 30 characters': 'Cada nombre de etapa debe tener de 1 a 30 caracteres',
    'Stage names must be different from each other': 'Los nombres de las etapas deben ser distintos entre sí', 'Stage names cannot start with "__renaming_"': 'Los nombres de las etapas no pueden empezar con "__renaming_"',
    'Invalid "in production" stages': 'Etapas “en producción” no válidas',
    'A job can have at most 1000 materials': 'Un trabajo puede tener como máximo 1000 materiales', 'A job can have at most 25 files': 'Un trabajo puede tener como máximo 25 archivos',
    'A material name must be 1 to 160 characters': 'El nombre del material debe tener de 1 a 160 caracteres', 'A material quantity is too long (max 40 characters)': 'La cantidad del material es demasiado larga (máx. 40 caracteres)',
    'Each material needs a name': 'Cada material necesita un nombre', 'Send 1 to 300 materials at a time': 'Envía de 1 a 300 materiales a la vez',
    'Only PDF build sheets can be read automatically': 'Solo las hojas de construcción en PDF se pueden leer automáticamente', 'That PDF is too large to read automatically (max 20 MB)': 'Ese PDF es demasiado grande para leerlo automáticamente (máx. 20 MB)',
    'That file is not a valid PDF': 'Ese archivo no es un PDF válido', 'The file is empty': 'El archivo está vacío', 'The file is missing from the server disk': 'El archivo no está en el disco del servidor',
    'That file type is not allowed. Use PDF, image, Excel, Word, CSV or text files.': 'Ese tipo de archivo no está permitido. Usa PDF, imagen, Excel, Word, CSV o texto.',
    'Upload interrupted': 'Subida interrumpida', 'Request interrupted': 'Solicitud interrumpida',
    'Another build sheet is being read. Try again in a minute.': 'Se está leyendo otra hoja de construcción. Inténtalo de nuevo en un minuto.',
    'Automatic material lists are not set up on this server. Ask IT to set ANTHROPIC_API_KEY, or type the list in.': 'Las listas de material automáticas no están configuradas en este servidor. Pide a TI que configure ANTHROPIC_API_KEY, o escribe la lista a mano.',
    'The build sheet could not be read. Type the list in instead.': 'No se pudo leer la hoja de construcción. Escribe la lista a mano.',
    'Type CLEAR ALL to confirm': 'Escribe CLEAR ALL (en inglés y en mayúsculas) para confirmar', 'Clearing all data is switched off on this server (ALLOW_CLEAR=0)': 'Borrar todos los datos está desactivado en este servidor (ALLOW_CLEAR=0)',
    'Employees must be a list of names': 'Los empleados deben ser una lista de nombres', 'There can be at most 200 employees': 'Puede haber como máximo 200 empleados',
    'An employee name must be 60 characters or fewer': 'Un nombre de empleado debe tener 60 caracteres o menos', 'Employee names must be different from each other': 'Los nombres de los empleados deben ser distintos entre sí',
    'Request body must be a JSON object': 'El cuerpo de la solicitud debe ser un objeto JSON',
  };
  const ERR_RE = [
    [/^(.+) is required$/, (m, f) => `${I.label(f)}: campo obligatorio`],
    [/^(.+) is too long \(max (\d+) characters\)$/, (m, f, n) => `${I.label(f)}: demasiado largo (máx. ${n} caracteres)`],
    [/^(.+) must be a number from (.+) to (.+)$/, (m, f, a, b) => `${I.label(f)}: debe ser un número de ${a} a ${b}`],
    [/^(.+) must be a whole number from (.+) to (.+)$/, (m, f, a, b) => `${I.label(f)}: debe ser un número entero de ${a} a ${b}`],
    [/^(.+) must be a whole number$/, (m, f) => `${I.label(f)}: debe ser un número entero`],
    [/^(.+) must be text$/, (m, f) => `${I.label(f)}: debe ser texto`],
    [/^(.+) must be yes or no$/, (m, f) => `${I.label(f)}: debe ser sí o no`],
    [/^Work order number (.+) is already used by another order$/, (m, w) => `El número de orden de trabajo ${w} ya lo usa otra orden`],
    [/^There must be exactly (\d+) stages \(adding or removing stages is done by IT\)$/, (m, n) => `Debe haber exactamente ${n} etapas (agregar o quitar etapas lo hace TI)`],
    [/^File too large \(max (\d+) MB\)$/, (m, n) => `Archivo demasiado grande (máx. ${n} MB)`],
    [/^Employee name listed twice: (.+)$/, (m, n) => `Nombre de empleado repetido: ${n}`],
    [/^Error (\d+)$/, (m, n) => `Error ${n}`],
    [/^This job is marked as not needing NETA testing, so it can't be put in (.+)\. Tick "Requires NETA testing" first\.$/, (m, s) => `Este trabajo está marcado como sin pruebas NETA, así que no se puede poner en ${I.stage(s)}. Primero marca “Requiere pruebas NETA”.`],
    [/^This job requires NETA testing\. Tick "NETA testing complete" before it moves past (.+); to change NETA on a job already past it, move it back first\.$/, (m, s) => `Este trabajo requiere pruebas NETA. Marca “Pruebas NETA completas” antes de pasar de ${I.stage(s)}. Para cambiar NETA en un trabajo que ya pasó esa etapa, primero devuélvelo.`],
    [/^Could not reach the reading service \((.+)\)\. Type the list in, or try again\.$/, () => 'No se pudo contactar el servicio de lectura. Escribe la lista a mano o inténtalo de nuevo.'],
    [/^The reading service refused the request \(HTTP (\d+)\)\./, (m, n) => `El servicio de lectura rechazó la solicitud (HTTP ${n}). Pide a TI que revise la clave de API y el acceso a la red.`],
  ];
  const LABEL_ES = { 'Project manager': 'Gerente de proyecto', 'Job number': 'Número de trabajo', 'Work order': 'Orden de trabajo', 'Crew': 'Cuadrilla', 'Assembly': 'Ensamble', 'Jobsite': 'Obra',
    'Next step': 'Siguiente paso', 'Notes': 'Notas', 'Quantity': 'Cantidad', 'Quantity complete': 'Cantidad terminada', 'Budget hours': 'Horas presupuestadas', 'Actual hours': 'Horas reales',
    'Delivery date': 'Fecha de entrega', 'Stage': 'Etapa', 'On hold': 'En espera', 'NETA testing': 'Pruebas NETA', 'NETA complete': 'Pruebas NETA completas', 'Priority': 'Prioridad',
    'Seconds per page': 'Segundos por página', 'Jobs per person per day': 'Trabajos por persona al día', '"Due soon" days': 'Días de aviso de entrega' };

  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const fill = (s, v) => v ? s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m)) : s;
  const I = {
    lang, loc: lang === 'es' ? 'es-US' : undefined,   // undefined = the browser's own format, as before
    // t('English text with {slots}', { slots: value })
    t(s, v) { return fill(lang === 'es' && has(ES, s) ? ES[s] : s, v); },
    // the display name of a stage (only the ten standard names are translated)
    stage(n) { return lang === 'es' && has(STAGE_ES, n) ? STAGE_ES[n] : (lang === 'es' && has(ES, n) ? ES[n] : n); },
    label(f) { return has(LABEL_ES, f) ? LABEL_ES[f] : f; },
    // a message from the server
    err(m) {
      if (lang !== 'es' || typeof m !== 'string') return m;
      if (has(ERR_ES, m)) return ERR_ES[m];
      for (const [re, fn] of ERR_RE) { const x = re.exec(m); if (x) return fn(...x); }
      return m;
    },
    set(l) {
      try { localStorage.setItem('lang', l); } catch { /* ignore */ }
      const u = new URL(location.href); u.searchParams.delete('lang'); location.replace(u.toString());   // drop ?lang= so it cannot override the choice just made
    },
    toggle() { I.set(lang === 'es' ? 'en' : 'es'); },
  };
  window.I = I; window.t = I.t;
  addEventListener('storage', e => { if (e.key === 'lang' && (e.newValue === 'es' ? 'es' : 'en') !== lang) location.reload(); });   // the TV and the update page in one browser stay in step
  document.documentElement.lang = lang;

  // Static page text: translate in place once the page has loaded (English stays as written in the HTML).
  I.apply = function () {
    if (lang !== 'es') return;
    const norm = s => s.replace(/\s+/g, ' ').trim();
    const W = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), nodes = [];
    for (let n; (n = W.nextNode());) nodes.push(n);
    for (const n of nodes) {
      if (/^(SCRIPT|STYLE)$/.test(n.parentNode.nodeName)) continue;
      const k = norm(n.nodeValue); if (!k || !has(ES, k)) continue;
      n.nodeValue = n.nodeValue.replace(k, ES[k]);
    }
    for (const e of document.querySelectorAll('[data-h]')) { const h = has(ES, 'h:' + e.dataset.h) && ES['h:' + e.dataset.h]; if (h) e.innerHTML = h; }
    for (const a of ['placeholder', 'aria-label', 'title', 'alt'])
      for (const e of document.querySelectorAll('[' + a + ']')) { const v = e.getAttribute(a); if (v && has(ES, v)) e.setAttribute(a, ES[v]); }
    if (has(ES, document.title)) document.title = ES[document.title];
  };
  I.button = function (b) { b.textContent = lang === 'es' ? 'English' : 'Español'; b.title = lang === 'es' ? 'Cambiar a inglés' : 'Cambiar a español'; b.setAttribute('aria-label', b.title); b.onclick = I.toggle; };
})();
